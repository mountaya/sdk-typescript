/**
 * Searching for places and for the reader's own resources, and acting on a result.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * These are the SEARCH SURFACE's own verbs, and they overlap the `studio.data.*` reads on
 * purpose. `studio.data.search` answers a question; `studio.search.run` fills one section of a
 * tab that fans out a call per target so a slow branch never blocks a fast one, and the
 * highlight / selectResult verbs are what a result ROW does when a person activates it.
 */

import * as z from "zod";

import type { DataSchema } from "@mountaya/client";

import {
  boundingBoxSchema,
  dataLanguageSchema,
  emptyInput,
  limitSchema,
  lngLatSchema,
  toolNoDataSchema,
} from "../../bus/contracts/shared.js";
import {
  poiCategorySchema,
  QUERY_TEXT_MAX,
  requiresSearchText,
  searchResultSchema,
} from "../../data/contracts/data.js";
import { openedOutputSchema } from "../../itinerary/contracts/itinerary.js";

/**
 * POSITION_MIN_ORDINATES is the fewest numbers a position of a way's trace holds: its longitude
 * and its latitude.
 */
const POSITION_MIN_ORDINATES = 2;

/**
 * wayTraceSchema is a way's trace as a search row hands it on: positions of two numbers or more,
 * each answered as its `[lng, lat]` pair. An ordinate past the second (an altitude) is dropped,
 * since the highlight draws the trace flat.
 */
const wayTraceSchema = z.array(
  z
    .array(z.number())
    .min(POSITION_MIN_ORDINATES)
    .transform((position): [number, number] => {
      // The floor of two holds both ordinates; the defaults only satisfy the index's type.
      const [lng = 0, lat = 0] = position;

      return [lng, lat];
    }),
);

/**
 * SearchTargetName is one entity class the unified search runs over.
 *
 * The name is a FIELD of `SearchTargetsInput`, a set of per-target booleans, rather than a
 * member of the `SearchTarget` enum: the query enables targets by flag, so the flag names are
 * the vocabulary these verbs speak.
 */
type SearchTargetName = keyof DataSchema.SearchTargetsInput;

/**
 * searchTargets is every entity class the unified search runs over, each keyed by itself.
 *
 * The `satisfies` clause ties it to `SearchTargetsInput`'s keys in both directions: a target the
 * schema grows leaves a missing key, and a key the schema does not declare is an excess property
 * of the literal, so `tsc` fails either way. Routes are absent because the schema carries no
 * route target.
 */
const searchTargets = {
  collections: "collections",
  itineraries: "itineraries",
  places: "places",
  pois: "pois",
  ways: "ways",
  zones: "zones",
} as const satisfies { [K in SearchTargetName]: K };

/** searchTargetSchema picks which section a single run covers: a member of {@link searchTargets}. */
const searchTargetSchema = z.enum(searchTargets);

/** Every `studio.search` verb a consumer can drive, keyed by the name the bus dispatches. */
export const searchToolContracts = {
  "studio.search.clearHighlight": {
    capability: "authenticated",
    description: "Clear the transient search-result overlay from the map.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.search.highlight": {
    capability: "authenticated",
    description:
      "Paint a transient search-result overlay on the map: a place pin, a POI category icon, or a way polyline / dashed bounds rectangle.",
    // The union mirrors the map's own highlight shape so a parsed value is forwarded unchanged.
    // A place is the POI pin carrying a point, in the accent the map is drawn under; a POI reuses
    // the tile-overlay category icon and colour; a way prefers a cased, haloed polyline in the
    // accent, with the bbox rectangle as the approximate-extent fallback.
    input: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("place"), point: lngLatSchema }),
      z.object({ category: poiCategorySchema, kind: z.literal("poi"), point: lngLatSchema }),
      z.object({
        anchor: lngLatSchema,
        bounds: boundingBoxSchema.optional(),
        coordinates: wayTraceSchema.optional(),
        kind: z.literal("way"),
      }),
    ]),
    output: toolNoDataSchema,
  },
  "studio.search.query.set": {
    capability: "authenticated",
    description: "Set the search box value; the search effect re-runs against it.",
    input: z.object({ query: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.search.run": {
    capability: "authenticated",
    description:
      "Run the unified search for a single target (places, pois, ways, itineraries, zones, or collections) and return that target's section.",
    // `target` picks the one section to run: the caller flips exactly that flag and leaves every
    // other target off. `focus` biases ranking toward a coordinate and `bbox` restricts the area
    // to the viewport. The query may be empty for the pois target alone, the Data API's own rule.
    input: z
      .object({
        bbox: boundingBoxSchema.optional(),
        focus: lngLatSchema.optional(),
        language: dataLanguageSchema.optional(),
        limit: limitSchema.optional(),
        query: z.string().trim().max(QUERY_TEXT_MAX),
        target: searchTargetSchema,
      })
      .refine((input) => input.query.length > 0 || !requiresSearchText([input.target]), {
        message: "A query is required for every target but pois.",
        path: ["query"],
      }),
    // The Data API's search result, as `studio.data.search` answers it: the section of the one
    // target asked for, or that target's failure under `errors`.
    output: searchResultSchema,
  },
  "studio.search.selectResult": {
    capability: "authenticated",
    description:
      "Activate a search result: move the camera, paint the highlight, and open the matching editor surface for an itinerary, collection, or zone.",
    // Each variant carries the minimum the activation chain needs. A place / poi / way flows
    // into a camera move plus a highlight; an itinerary / collection / zone clears any previous
    // highlight and opens the matching editor surface.
    input: z.discriminatedUnion("kind", [
      z.object({
        bounds: boundingBoxSchema.optional(),
        kind: z.literal("place"),
        point: lngLatSchema,
      }),
      z.object({ category: poiCategorySchema, kind: z.literal("poi"), point: lngLatSchema }),
      z.object({
        anchor: lngLatSchema,
        bounds: boundingBoxSchema.optional(),
        coordinates: wayTraceSchema.optional(),
        kind: z.literal("way"),
      }),
      z.object({
        bounds: boundingBoxSchema.optional(),
        itineraryId: z.string(),
        kind: z.literal("itinerary"),
        start: lngLatSchema.optional(),
      }),
      z.object({
        collectionId: z.string(),
        // Null for a collection with no description, as the search result reports it.
        description: z.string().nullable(),
        isPrivate: z.boolean(),
        kind: z.literal("collection"),
        name: z.string(),
      }),
      z.object({
        bounds: boundingBoxSchema.optional(),
        kind: z.literal("zone"),
        point: lngLatSchema.optional(),
        zoneId: z.string(),
      }),
    ]),
    // No data for a result it activated. The one answer with data is an itinerary open's or a
    // zone open's own, handed back as it came when a newer open overtook it: `opened` is then
    // false, and nothing of that itinerary or zone is on screen.
    output: openedOutputSchema.optional(),
  },
  "studio.search.viewportScope.set": {
    capability: "authenticated",
    description:
      "Set the search viewport-scope flag (true = restrict to viewport, false = unscoped).",
    input: z.object({ scoped: z.boolean() }),
    output: toolNoDataSchema,
  },
} as const;
