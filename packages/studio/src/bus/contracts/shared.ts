/**
 * The vocabulary more than one tool contract is written in.
 *
 * A schema lands here the moment a SECOND namespace needs it, and not before. The alternative,
 * every namespace declaring its own `[lng, lat]`, is the specific failure a shared file
 * prevents: two tuples that agree today, one of which grows a bound later, and a payload the map
 * accepts from one verb and rejects from another.
 */

import * as z from "zod";

import type { DataSchema } from "@mountaya/client";
import type { BoundingBox } from "@mountaya/elements/geo";
import {
  DIRECTIONS_VIA_MAX,
  DIRECTIONS_VIA_MIN,
  SEARCH_LIMIT_MAX,
  SEGMENT_MIN_VIAS,
} from "@mountaya/elements/geo";
import type { ItineraryEmphasis } from "@mountaya/elements/map-client";

/**
 * lngLatSchema is a `[lng, lat]` pair as the bus carries it.
 *
 * A tuple rather than an object because that is what the wire and every geometry library
 * use, and unbounded because a via arrives from a projection the caller already trusts:
 * the bounded variant belongs to the parametric zone builders, where a centre outside the
 * world is a typo rather than a rounding.
 */
export const lngLatSchema = z.tuple([z.number(), z.number()]);

/**
 * viasSchema is the via list a routed segment is defined by, bounded at both ends.
 *
 * The floor is what makes a line a line. The ceiling is the router's, not a preference: a
 * request past it is refused upstream, so accepting one here would turn a bounded input
 * error into a failed round trip.
 */
export const viasSchema = z.array(lngLatSchema).min(DIRECTIONS_VIA_MIN).max(DIRECTIONS_VIA_MAX);

/**
 * segmentLineSchema is the coordinate run a FREEHAND segment is defined by.
 *
 * The floor is `viasSchema`'s and for the same reason: a line needs two ends. There is no
 * ceiling: a freehand line is drawn rather than routed, so nothing upstream is asked to solve
 * it and the router's waypoint limit does not apply.
 */
export const segmentLineSchema = z.array(lngLatSchema).min(SEGMENT_MIN_VIAS);

/**
 * itineraryEmphasisSchema is how the map dims what is not being looked at.
 *
 * `none` restores every itinerary; `dimAll` dims all of them (the cursor is in the list but
 * over no row); the rest keep one target at full opacity and dim the rest. `segments` is
 * `segment` over a run: a caller that reads several chain entries as one row resolves them
 * to real ids at its own boundary, so the map keeps taking segment ids and never learns what
 * made them a set.
 *
 * `waypoint` dims the other POINTS and leaves the lines at full strength, because a waypoint
 * is a dot ON a route: the route is what places it, and while one is dragged the route is
 * also the target the magnet snaps onto.
 */
export const itineraryEmphasisSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("none") }),
  z.object({ mode: z.literal("dimAll") }),
  z.object({ id: z.string(), mode: z.literal("itinerary") }),
  z.object({ id: z.string(), mode: z.literal("segment") }),
  z.object({ ids: z.array(z.string()).min(1), mode: z.literal("segments") }),
  z.object({ id: z.string(), mode: z.literal("waypoint") }),
]) satisfies z.ZodType<ItineraryEmphasis>;

/** The one id every itinerary-scoped verb is keyed on. */
export const itineraryRefInput = z.object({ itineraryId: z.string() });

/** The two ids every itinerary-scoped segment verb is keyed on. */
export const segmentRefInput = z.object({ itineraryId: z.string(), segmentId: z.string() });

/** The two ids every itinerary-scoped waypoint verb is keyed on. */
export const waypointRefInput = z.object({ itineraryId: z.string(), waypointId: z.string() });

/**
 * A dialog opened over an itinerary, optionally narrowed to one segment.
 *
 * `null` and absent both mean the whole itinerary, and both are accepted because the two
 * arrive from different places: a menu item that never had a segment omits the key, while a
 * row that cleared its selection sends null.
 */
export const itineraryDialogInput = z.object({
  itineraryId: z.string(),
  segmentId: z.string().nullable().optional(),
});

/**
 * emptyInput is the schema of a verb that takes no arguments.
 *
 * There are two kinds, and one schema is right for both. A camera verb has no target to name:
 * it acts on the map the bus is bound to. A read has no parameters: it answers about the
 * studio as it currently stands. Spelling either as `z.object({})` rather than omitting the
 * field is what makes the input STRICT: a caller that sends a stray argument is told, instead
 * of having it silently ignored.
 */
export const emptyInput = z.object({});

// The schema of a verb that answers no data, handed on from its leaf so that a contract reading
// the shared inputs here reads it beside them.
export { toolNoDataSchema } from "./noData.js";

/**
 * boundingBoxSchema is a `[west, south, east, north]` box in WGS 84 degrees, the runtime
 * validator for the {@link BoundingBox} `@mountaya/elements/geo` publishes.
 *
 * One schema for the map's fit verbs and the Data API's spatial filters, because they take the
 * same four numbers: `[minLng, minLat, maxLng, maxLat]` and `[west, south, east, north]` are
 * two vocabularies for one box, and two schemas would be two chances for one of them to grow a
 * bound the other does not.
 *
 * The tuple is what proves the 4-length at the boundary; everything downstream takes the
 * structural `number[]` and would accept a three-element box without complaint.
 */
export const boundingBoxSchema = z.tuple([
  z.number(),
  z.number(),
  z.number(),
  z.number(),
]) satisfies z.ZodType<BoundingBox>;

/**
 * dataLanguages is every result language the Data API declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `Language` in both directions: a language the
 * contract adds leaves a missing key, and a key the contract does not declare is an excess
 * property of the literal, so `tsc` fails either way. Each value is typed by its own key, so none
 * can name another language in place of its own.
 */
const dataLanguages = {
  DE: "DE",
  EN: "EN",
  ES: "ES",
  FR: "FR",
  IT: "IT",
  JA: "JA",
  ZH: "ZH",
} as const satisfies { [K in DataSchema.Language]: K };

/**
 * The result-language vocabulary the Data API biases names toward: every member of
 * {@link dataLanguages}.
 *
 * UPPERCASE, mirroring the `Language` enum the GraphQL surface carries, and deliberately not
 * the same vocabulary as `languageSchema`, which is the lowercase UI and embed code (`"en"`,
 * `"fr"`). Two enums, two wire surfaces, two spellings of the same languages.
 *
 * It is `dataLanguage*` rather than `language*` for exactly that reason. Under the shared name a
 * file could import either, both compile, and the one that arrives is whichever the import line
 * happened to say: an `"EN"` sent where `"en"` belongs is a request the API refuses as an
 * invalid enum, and nothing about the call site would suggest why.
 */
export const dataLanguageSchema = z.enum(dataLanguages);

/** RESULT_LIMIT_MIN is the fewest results a query asks for. */
const RESULT_LIMIT_MIN = 1;

/**
 * limitSchema enforces the Data API's per-query result window at the boundary: at least one
 * result, and at most `SEARCH_LIMIT_MAX`, the ceiling the elements declare once and their search
 * engine refuses a limit past. It is read from `@mountaya/elements/geo`, which this module loads
 * for the bounds of a via list, so a contract loads the elements' search entry for no number.
 *
 * The ceiling is the Data API's, not a preference: the API refuses a larger `limit`, so
 * accepting one here would turn a bounded input error into a failed round trip.
 */
export const limitSchema = z.number().int().min(RESULT_LIMIT_MIN).max(SEARCH_LIMIT_MAX);
