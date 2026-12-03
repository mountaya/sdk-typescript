// GENERATED FILE. DO NOT EDIT.
//
// Types for the public Data API, generated from
// the mountaya/schemas contract (graphql/data/*.graphqls).
//
// The SDL is authored in mountaya/schemas (graphql/data); edit it there,
// not here.

import type * as GeoJSON from "geojson";

export type Maybe<T> = T | null;
export type InputMaybe<T> = Maybe<T>;
/** All built-in and custom scalars, mapped to their actual values */
export type Scalars = {
  ID: { input: string; output: string };
  String: { input: string; output: string };
  Boolean: { input: boolean; output: boolean };
  Int: { input: number; output: number };
  Float: { input: number; output: number };
  /**
   * An instant in time, serialized as an RFC 3339 timestamp in UTC. For example
   * "2026-07-28T12:10:00Z".
   *
   * Declared as a scalar rather than left as a String so that the format reaches
   * introspection: a generated client can map it to its language's date type instead
   * of handing the caller a string to parse. The REST surfaces type the same fields
   * `format: date-time`, which is the same thing said in OpenAPI's vocabulary.
   */
  DateTime: { input: Date; output: Date };
  /**
   * A single GeoJSON *geometry* object (RFC 7946), carried as a JSON scalar.
   *
   * The accepted "type" values are the seven RFC 7946 geometry types, and nothing
   * else: "Point", "MultiPoint", "LineString", "MultiLineString", "Polygon",
   * "MultiPolygon", and "GeometryCollection".
   *
   * "Feature" and "FeatureCollection" are rejected. They wrap a geometry in
   * properties this API has no use for, so send the geometry itself. To pass a
   * feature you already hold, send its "geometry" member. To pass several geometries,
   * use a "GeometryCollection", or the multi-part type matching them.
   *
   * "type" is matched exactly and is case-sensitive: "point" and "LINESTRING" are
   * both refused. The spelling above is the only one accepted for each type. A value
   * this scalar refuses is VALIDATION_FAILED, and its message is in English whatever
   * the Accept-Language header asks for.
   *
   * Six of the seven carry their positions in "coordinates". A "GeometryCollection"
   * is the exception: it carries a "geometries" array of geometry objects instead,
   * and RFC 7946 does not allow one to be nested inside another, so its members are
   * always the six coordinate-bearing types.
   *
   * A position is [longitude, latitude] or [longitude, latitude, altitude], in WGS 84
   * decimal degrees, with altitude in meters when present.
   *
   * For a route: {"type": "LineString", "coordinates": [[6.86, 45.83, 1035], [6.87, 45.84, 1120], ...]}.
   * For an isochrone: {"type": "Polygon", "coordinates": [[[6.86, 45.83], [6.87, 45.84], ...]]}.
   */
  GeoJSON: { input: GeoJSON.Geometry; output: GeoJSON.Geometry };
  /**
   * An absolute URL, serialized as a string. For example
   * "https://www.example.com/refuge". Always absolute: a relative reference is never
   * returned and is not accepted.
   *
   * Declared as a scalar for the same reason as DateTime: so that a client generator
   * sees the format rather than a bare String. The REST surfaces type the same
   * fields `format: uri`.
   */
  URL: { input: string; output: string };
};

/**
 * Activity identifier. Each activity uses a different routing profile optimized
 * for its terrain and movement style.
 *
 * The REST surfaces spell these values the way they spell every shared enum:
 * lowercased, with each underscore turned into a hyphen, so `HIKING_AND_TRAIL`
 * here is `hiking-and-trail` there.
 */
export type ActivitySlug =
  /** Backcountry (off-piste) skiing. Freehand line editing only; turn-by-turn directions are not available, so you draw the route yourself. Default speed: ~4 km/h. */
  | "BACKCOUNTRY_SKIING"
  /** Cross-country (nordic) skiing on groomed trails. Balanced routing that favors designated tracks; waypoints must lie within about 400 m of a routable way. Default speed: ~8 km/h. */
  | "CROSS_COUNTRY_SKIING"
  /** Gravel biking on mixed-surface roads and tracks. Unavailable: the activity catalog does not list it, and a request naming it is refused, for routing, freehand line editing and analysis alike. Default speed: ~20 km/h. */
  | "GRAVEL_BIKE"
  /** Hiking and trail running on footpaths. Balanced routing that favors trails, paths, and quieter, greener ways; waypoints must lie within about 400 m of a routable path. Default speed: ~4.5 km/h. */
  | "HIKING_AND_TRAIL"
  /** Mountain biking on off-road trails and singletrack. Unavailable: the activity catalog does not list it, and a request naming it is refused, for routing, freehand line editing and analysis alike. Default speed: ~15 km/h. */
  | "MOUNTAIN_BIKE"
  /** Expert trail routing on the same trail network as HIKING_AND_TRAIL, tuned for maximum reach: most-direct routing, no scenic bias, and unlimited waypoint snapping, so routes can start or end far off-network and follow very unconventional lines (only ferries are excluded). Also supports freehand line editing. Default speed: ~8 km/h. */
  | "PROFESSIONAL_TRAIL"
  /** Road cycling on paved roads and cycleways. Routes on the paved network with surface analysis. Default speed: ~25 km/h. */
  | "ROAD_CYCLING"
  /** Road and path running. Fastest-preference routing that favors runnable surfaces; waypoints must lie within about 400 m of a routable way. For trail running, use HIKING_AND_TRAIL. Default speed: ~10 km/h. */
  | "RUNNING"
  /** Ski touring, ascending and descending off-piste. Routes on the trail network with unlimited waypoint snapping, so high-alpine points far from mapped trails still route; also supports freehand line editing. Default speed: ~4 km/h. */
  | "SKI_TOURING"
  /** Snowshoe walking on snow-covered terrain. Routes on the trail network with relaxed waypoint snapping (up to a few km) for off-trail backcountry points; also supports freehand line editing. Default speed: ~3.5 km/h. */
  | "SNOWSHOE_WALKING";

/** Input for analyzing surface and way type of an existing geometry. */
export type AnalyzeGeometryInput = {
  /** Activity to use for analysis. */
  activity: ActivitySlug;
  /**
   * Ordered list of [longitude, latitude] coordinate pairs forming the geometry (WGS 84).
   * Between 2 and 10,000 positions; a count outside that range is VALIDATION_FAILED
   * at ["input", "coordinates"]. The line, measured along its positions, is at
   * most 500 km long; a longer one is VALIDATION_FAILED at
   * ["input", "coordinates"], decided before any elevation or routing work. Each
   * is exactly two numbers, a longitude between -180 and 180 and a latitude
   * between -90 and 90, and one that is not is VALIDATION_FAILED at
   * ["input", "coordinates", i].
   * Example: [[6.8667, 45.9195], [6.8712, 45.9231], [6.8790, 45.9160]] (a short trail segment).
   */
  coordinates: Array<Array<Scalars["Float"]["input"]>>;
  /**
   * Travel speed in km/h on LEVEL ground, a finite number greater than 0 (anything
   * else, NaN and Infinity included, is VALIDATION_FAILED at ["input", "speed"],
   * never answered at the activity default), replacing the activity's default as
   * the pace `duration` is anchored to. Omitted uses the activity default. Each
   * stretch's resolved speed is capped at the activity's maximum speed (see
   * SpeedInfo).
   *
   * It is the same field, meaning the same thing, that `directions` and
   * `suggestions` take, which is the point of it being here. A drawn line
   * previewed at the pace it will be saved at and the segment it becomes report
   * the same duration; without it, analyzing a line could only ever answer at the
   * activity default while the saved segment answered at the user's speed.
   * Example: 4.5 for hiking, 25.0 for road cycling.
   */
  speed?: InputMaybe<Scalars["Float"]["input"]> | undefined;
};

/**
 * The result of `analyzeGeometry`.
 *
 * It wraps `GeometryAnalysis` rather than returning it directly, which is how it
 * carries `duration` beside the analysis without changing the type that
 * `DirectionsRoute` and `SuggestionRoute` also expose as `analysis`. Every other
 * query on this API returns a `*Result` for the same reason.
 */
export type AnalyzeGeometryResult = {
  /**
   * The analysis of the submitted geometry: elevation, slope, surface, way type,
   * trail difficulty and route-level advisories.
   *
   * A stretch the routing engine fails to classify on Mountaya's side is reported
   * as one UNKNOWN segment, as a stretch it has no data for is, and the field then
   * carries an INTERNAL_ERROR entry in `errors` beside the analysis, which keeps
   * everything else it read. Such a request is recorded as a failure (5xx), so it
   * counts toward neither the monthly allowance nor an invoice.
   */
  analysis: GeometryAnalysis;
  /**
   * Estimated travel duration of the submitted geometry in seconds, over the
   * terrain the analysis just read.
   *
   * It is the same travel-time model, over the same ground, that `directions` and
   * `suggestions` report, so a freehand line previewed here and the segment it
   * becomes agree. Integrating `analysis.speedInfo` over the geometry reproduces
   * this number exactly. Example: 18720.0 for a 5h12m line.
   */
  duration: Scalars["Float"]["output"];
};

/** Compass octant of a downhill aspect direction. */
export type AspectOctant =
  /** East-facing (67.5-112.5 degrees). */
  | "EAST"
  /** North-facing (337.5-22.5 degrees). */
  | "NORTH"
  /** Northeast-facing (22.5-67.5 degrees). */
  | "NORTH_EAST"
  /** Northwest-facing (292.5-337.5 degrees). */
  | "NORTH_WEST"
  /** South-facing (157.5-202.5 degrees). */
  | "SOUTH"
  /** Southeast-facing (112.5-157.5 degrees). */
  | "SOUTH_EAST"
  /** Southwest-facing (202.5-247.5 degrees). */
  | "SOUTH_WEST"
  /** West-facing (247.5-292.5 degrees). */
  | "WEST";

/**
 * What a directions request's `avoid` list actually achieved. Without it an
 * unchanged route is ambiguous: a caller cannot tell "there was nothing to avoid"
 * from "no route survived the constraint".
 */
export type AvoidanceOutcome =
  /** The route returned was re-routed with the offending ways excluded, up to about 10 km of hazardous way in total, so a longer hazard can still be crossed. It may also carry a DIFFERENT hazard, so read the advisories rather than assuming. */
  | "APPLIED"
  /** Avoidance was requested and no stretch of the route was found on a named hazard, so nothing was re-routed. A hazard known only from the routing engine's route-level warning leaves no stretch to route around, so read the advisories as well. */
  | "NOT_NEEDED"
  /** The request carried no `avoid` list. */
  | "NOT_REQUESTED"
  /** The hazards were found and excluded, but no route survived, so the route returned is the original one and still crosses them. Usually means a waypoint sits on the hazardous way itself, which no exclusion can route around. Also the outcome of a re-route that failed on Mountaya's side, which an INTERNAL_ERROR entry in `errors` then flags beside the route. */
  | "NO_ROUTE";

/**
 * Buffered-area input combining a GeoJSON geometry with a radial buffer
 * distance in meters. The buffer expands the geometry into a search area for
 * the POI query.
 */
export type BufferedAreaInput = {
  /**
   * Radial buffer distance in meters used to expand the geometry. Must be
   * between 1 and 5000 (VALIDATION_FAILED at ["input", "buffered", "bufferMeters"]
   * otherwise).
   */
  bufferMeters: Scalars["Float"]["input"];
  /**
   * GeoJSON LineString or Polygon used as the spine of the buffered area. It
   * carries 2 to 10,000 positions, a Polygon's holes counting toward that total,
   * and the line, or a Polygon's outer ring, is at most 500 km long. Any other
   * type, or a geometry outside those bounds, is VALIDATION_FAILED at or below
   * ["input", "buffered", "geometry"].
   */
  geometry: Scalars["GeoJSON"]["input"];
};

/**
 * Aggregate counts for a collection returned by the collections target. Modelled
 * as an object (rather than a flat scalar) so a further count can be added without
 * a breaking change. Mirrors `CollectionCount` on the REST resource field for
 * field, so one collection reports the same totals through either API.
 */
export type CollectionCount = {
  /** Total number of itineraries contained in the collection. */
  itineraries: Scalars["Int"]["output"];
  /** Total number of zones contained in the collection. */
  zones: Scalars["Int"]["output"];
};

/** A lightweight collection reference returned by the collections target. */
export type CollectionSearchResult = {
  /**
   * Bounding box of the collection's itineraries as [west, south, east, north],
   * measured as the caller sees them: the same box as the `bbox` of the
   * collection's tile specification, so one across the antimeridian has west
   * greater than east. It covers itineraries only, never a zone. Under a session
   * token minted without `user_id`, the public itineraries as last published, of
   * owners whose agreement includes Map Publishing; under one naming a member,
   * the drafts of the itineraries that member reaches. Null when none is drawn
   * for the caller.
   */
  bounds?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /** Aggregate counts for the collection. */
  count: CollectionCount;
  /** Free-text description of the collection. Null when it has none. */
  description?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Collection identifier. */
  id: Scalars["ID"]["output"];
  /**
   * Whether the collection is private. A private collection is reached only with a
   * key of the organization that owns it; no other organization's key reaches it,
   * even with its id. A public one ('anyone with the link') is also readable by id
   * with any other organization's key, but is never listed in another
   * organization's search results.
   */
  isPrivate: Scalars["Boolean"]["output"];
  /** Field that produced the match. */
  matchedField: MatchedField;
  /** Display name of the collection. */
  name: Scalars["String"]["output"];
  /**
   * Identifier of the organization that owns this collection. Null for a personal
   * collection, made from an individual account and owned by no organization.
   */
  organizationId?: Maybe<Scalars["ID"]["output"]> | undefined;
  /**
   * Relevance rank over the collection's name and description, always greater than 0,
   * higher being a better match; a match in the name weighs twice one in the
   * description. It orders the collections section of ONE response and nothing more.
   * The value comes from whichever of two ranking passes produced the match: a
   * full-text rank, which is unbounded above though in practice below 1, or, when
   * the full-text pass matches nothing and the query is at least two characters
   * long, a fuzzy similarity of the name alone, between 0.3 and 1, the match then
   * being in the name (`matchedField` is `NAME`). The two scales differ, so a score
   * is not comparable across responses, across targets, or against a fixed threshold.
   */
  score: Scalars["Float"]["output"];
};

/** Result of the collections target. */
export type CollectionsResult = {
  /** List of collection references ordered by relevance. */
  collections: Array<CollectionSearchResult>;
  /** Number of collections returned: the length of `collections`, at most `limit`. */
  count: Scalars["Int"]["output"];
};

/** Input for computing directions between waypoints. */
export type DirectionsInput = {
  /** Activity to use for routing. */
  activity: ActivitySlug;
  /**
   * Hazards to route around. Omitted or empty routes normally.
   *
   * Naming a hazard costs a second routing round-trip only when the first route
   * actually crosses it. Avoidance is best-effort: read `avoidance` on the result
   * to learn whether it was applied, and the analysis `advisories` to learn what
   * the returned route still crosses. A waypoint placed ON a hazardous way cannot
   * be routed around and yields `NO_ROUTE`. A re-route that fails on Mountaya's
   * side keeps the first route as `NO_ROUTE` too, and the field then carries an
   * INTERNAL_ERROR entry in `errors` beside its data; such a request is recorded
   * as a failure (5xx), so it counts toward neither the monthly allowance nor an
   * invoice.
   *
   * Routing around a hazard needs the per-stretch hazard data the routing engine
   * returns with a route, and a SKI_TOURING, CROSS_COUNTRY_SKIING or
   * SNOWSHOE_WALKING route carries none. For those three, `avoidance` is always
   * NOT_NEEDED and the advisories alone report what the route crosses.
   */
  avoid?: InputMaybe<Array<RouteHazard>> | undefined;
  /**
   * Travel speed in km/h on LEVEL ground, a finite number greater than 0 (anything
   * else, NaN and Infinity included, is VALIDATION_FAILED at ["input", "speed"]).
   * When provided, it replaces the
   * selected activity's default as the flat pace the travel-time model starts
   * from.
   *
   * It is not the speed the route is travelled at: the model resolves a speed per
   * stretch from this pace and the ground (slower on a climb, faster on a
   * descent, and slower again over a coarse surface or a technical trail), caps
   * each stretch at the activity's maximum speed (see SpeedInfo), and integrates
   * the duration over that. Read `analysis.speedInfo` for what each stretch
   * resolved to. While no stretch reaches that cap, duration is inversely
   * proportional to this figure, so halving it doubles the duration.
   * Example: 4.5 for hiking, 25.0 for road cycling.
   */
  speed?: InputMaybe<Scalars["Float"]["input"]> | undefined;
  /**
   * Ordered list of waypoints as [longitude, latitude] coordinate pairs (WGS 84).
   * Must contain between 2 and 45 waypoints, and the straight-line polyline
   * through them, waypoint to waypoint, may be at most 100 km long; either refusal
   * is VALIDATION_FAILED at ["input", "waypoints"]. Each waypoint is exactly two
   * numbers, a longitude between -180 and 180 and a latitude between -90 and 90,
   * and one that is not is VALIDATION_FAILED at ["input", "waypoints", i]. The
   * count, the length and `speed` are checked before any single waypoint, so an
   * out-of-range waypoint that stretches the polyline past 100 km is first reported
   * at ["input", "waypoints"]. Prefer the fewest waypoints that pin the intended
   * route.
   *
   * A waypoint that no routable way reaches for the activity, or waypoints no
   * route connects, is refused with VALIDATION_FAILED at ["input", "waypoints"].
   * A request within the 100 km bound on the waypoints' line that the routing
   * engine still measures past it is VALIDATION_FAILED at ["input"], and its
   * message is the engine's own, in English whatever the Accept-Language header
   * asks for. Those are the routing engine's only answers that are the caller's
   * to fix: any other failure of the engine, its refusal of a parameter this API
   * built included, is INTERNAL_ERROR.
   * Example: [[6.8712, 45.9231], [6.9271, 45.9822]] (Chamonix to Argentière).
   */
  waypoints: Array<Array<Scalars["Float"]["input"]>>;
};

/** Result of a directions computation, containing one or more possible routes. */
export type DirectionsResult = {
  /** List of computed routes between the provided waypoints. */
  routes: Array<DirectionsRoute>;
};

/**
 * A single computed route with distance, duration, elevation, geometry, and
 * analysis.
 */
export type DirectionsRoute = {
  /**
   * Surface and way type analysis for the route geometry, including the
   * `advisories` naming any tollway or access-restricted way it crosses.
   */
  analysis: GeometryAnalysis;
  /**
   * What the request's `avoid` list achieved for this route. NOT_REQUESTED when
   * none was given.
   */
  avoidance: AvoidanceOutcome;
  /**
   * Total route distance in meters, measured as the planimetric great-circle
   * length of the geometry field, with elevation ignored.
   * Example: 15200.0 for a 15.2 km route.
   */
  distance: Scalars["Float"]["output"];
  /**
   * Estimated route duration in seconds, computed over the terrain the route
   * crosses rather than over its distance: the model charges for grade, surface
   * and trail difficulty edge by edge, anchored on the requested `speed` (or the
   * activity default) as the pace on level ground. Integrating
   * `analysis.speedInfo` over the geometry reproduces this number exactly.
   * Example: 18720.0 for a 5h12m route.
   */
  duration: Scalars["Float"]["output"];
  /**
   * Elevation summary including altitude bounds, total gain/loss, and gradient
   * extremes.
   */
  elevation: ElevationSummary;
  /** GeoJSON geometry representing the route path. */
  geometry: Scalars["GeoJSON"]["output"];
  /** Turn-by-turn direction steps along the route, in travel order. */
  steps: Array<DirectionsStep>;
  /**
   * Human-readable route summary.
   * Example: "15.2 km, ~4h12m, +720m / -430m elevation, 62% path, 28% track."
   */
  summary: Scalars["String"]["output"];
};

/**
 * A single turn-by-turn direction step referencing a coordinate index range on
 * the route geometry (same index basis as SurfaceInfo/WayTypeInfo/SlopeInfo).
 * Shared leaf type for both DirectionsRoute and SuggestionRoute.
 */
export type DirectionsStep = {
  /**
   * Length of this step in meters: the routing engine's figure for the step,
   * rescaled by the factor that takes the engine's own route length to the route's
   * measured `distance`.
   */
  distance: Scalars["Float"]["output"];
  /**
   * Estimated duration of this step in seconds, from the same travel-time model as
   * the route's `duration`, over the step's stretch of the geometry.
   */
  duration: Scalars["Float"]["output"];
  /**
   * For a roundabout maneuver, the 1-based exit to take. Null for any other
   * maneuver, matching `exit_number` on the REST resource, which is nullable for
   * the same reason.
   */
  exitNumber?: Maybe<Scalars["Int"]["output"]> | undefined;
  /** Start index in the route coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** Name of the way/street for this step. May be empty or "-" when unnamed. */
  name: Scalars["String"]["output"];
  /** End index in the route coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /** Maneuver to perform at the start of this step. */
  type: ManeuverType;
};

/**
 * Elevation summary for a computed route, including altitude bounds, total
 * elevation gain/loss, and gradient extremes.
 */
export type ElevationSummary = {
  /** Altitude range along the route in meters above sea level. */
  altitude: MetricRange;
  /** Total elevation gain (ascent) in meters. */
  ascent: Scalars["Float"]["output"];
  /** Total elevation loss (descent) in meters. */
  descent: Scalars["Float"]["output"];
  /**
   * Gradient range along the route in degrees. Positive values indicate uphill,
   * negative values indicate downhill.
   */
  gradient: MetricRange;
};

/**
 * The closed vocabulary of `extensions.code` on an error entry.
 *
 * It is declared as an enum so a client can switch on it exhaustively and have the
 * compiler say when a new code appears, rather than string-matching against a list
 * transcribed out of a description.
 *
 * This API sends BAD_REQUEST, VALIDATION_FAILED, UNAUTHORIZED, PAYMENT_REQUIRED,
 * FORBIDDEN, NOT_FOUND, METHOD_NOT_ALLOWED, PAYLOAD_TOO_LARGE, TOO_MANY_REQUESTS,
 * INTERNAL_ERROR, NOT_IMPLEMENTED and GATEWAY_TIMEOUT. CONFLICT, BAD_GATEWAY and
 * SERVICE_UNAVAILABLE are never sent here: they complete the vocabulary this API
 * shares with the REST surfaces, so one switch handles all three.
 *
 * The GraphQL protocol's own refusals, made before any field runs, carry codes
 * outside this enum, as the schema's introduction states: PERSISTED_QUERY_NOT_FOUND,
 * GRAPHQL_PARSE_FAILED and GRAPHQL_VALIDATION_FAILED, DEPTH_LIMIT_EXCEEDED for an
 * operation nested deeper than 15 levels, and COMPLEXITY_LIMIT_EXCEEDED for one
 * over the complexity ceiling of 500.
 *
 * The REST surfaces also define codes this API never sends.
 * AI_PROVIDER_NOT_CONFIGURED (on the Map Studio API) refines a 409 answered when an
 * agent run starts, which this API cannot do. IDEMPOTENCY_KEY_IN_USE and
 * IDEMPOTENCY_ANSWER_UNAVAILABLE (on the Map Studio API) refine the 409 of a write
 * sent with an Idempotency-Key, whose first request is still running or whose
 * first answer cannot be replayed, and PRECONDITION_FAILED (on the Map Studio
 * API) is the 412 of a write whose If-Match names a version the resource has moved
 * on from; this API takes no write, so it takes neither header.
 * REDELIVERY_IN_PROGRESS and SECRET_ROTATION_IN_OVERLAP (on the Map Studio API)
 * refine the 409 of a webhook endpoint's redelivery asked while another still
 * runs, and of its signing secret's rotation asked while the secret an earlier one
 * replaced still signs; this API takes no write. LIMIT_REACHED (on
 * the Map Studio API) refines the 429 that refuses a ceiling rather than a limit
 * counted over a window, and carries no Retry-After: the seats, the published
 * itineraries, the published zones, the invitations an organization may have
 * waiting at once (`pending-invitations`), the webhook endpoints it may hold,
 * the allowed domains it may list or the personal space's itineraries, none of
 * which this API reaches.
 */
export type ErrorCode =
  /** Never sent by this API. Part of the shared vocabulary. */
  | "BAD_GATEWAY"
  /** The request was malformed: on this API, a body not sent as application/json or that does not decode as a JSON object, or a request asking to upgrade its connection. The body is never echoed back. */
  | "BAD_REQUEST"
  /** Never sent by this API, which changes no state. Part of the shared vocabulary. */
  | "CONFLICT"
  /** The key does not carry a scope that authorizes this field, or the request's Origin or Referer is not among the organization's allowed domains. */
  | "FORBIDDEN"
  /** The request was still running when its time budget of 30 seconds ran out, and it is answered with HTTP status 504 in place of whatever was in flight, with no data. It is the same code the REST surfaces answer a spent budget with. Nothing about the request is wrong: send it again, or narrow it, a smaller matrix or fewer root fields, where it asks a lot. */
  | "GATEWAY_TIMEOUT"
  /** An unexpected server-side failure. Opaque by construction: no field path, no metadata. */
  | "INTERNAL_ERROR"
  /** The request used an HTTP method other than POST. */
  | "METHOD_NOT_ALLOWED"
  /** The addressed resource does not exist or is not visible to your key. The two are one answer, so it never confirms that an id exists. */
  | "NOT_FOUND"
  /** The field cannot be answered here. Sent only by `exportItinerary`, when downloads are unavailable. */
  | "NOT_IMPLEMENTED"
  /** The request body is over 32 MiB, the ceiling the Map Studio API holds most bodies to. It is refused once the credential has been checked and before anything reads the body, and no field runs. Or, as the entry of `itinerary` or `exportItinerary` in a 200 response, the itinerary holds more than 500,000 positions, more than one answer carries: that field is refused, its entry at the input as a whole rather than at any one of its fields, and the rest of the request runs. */
  | "PAYLOAD_TOO_LARGE"
  /** The organization does not hold the Data API, or it is billed by card and has no payment method on file. The Data API is held while the metered subscription the organization's first card opens is in force, or by the organization's agreement with Mountaya. The product is checked before the key's scope, so a key without the scope in an organization that does not hold the Data API is answered this rather than FORBIDDEN. The payment method is checked after the scope, so the same key in an organization with no payment method on file is answered FORBIDDEN. `exportItinerary` also answers it for the draft of an itinerary whose organization does not hold Map Publishing. */
  | "PAYMENT_REQUIRED"
  /** Never sent by this API. Part of the shared vocabulary. */
  | "SERVICE_UNAVAILABLE"
  /** A limit on the organization's requests to this API is spent, and the response carries `Retry-After`, the whole seconds until it lifts. Either its per-minute limit, 60 requests a minute unless its agreement sets another figure, which every key of the organization draws on: wait out the minute. Or its monthly allowance, 300,000 unless its agreement sets another figure or leaves it unlimited, which counts the root fields answered without an error over the organization's current billing period, the MCP server's included: every request of the organization's own clients is refused until the next billing period begins. A request made with a session token minted for studio-embedded counts toward neither, and is refused instead once a bound of its own is spent, as this API's introduction states. So is a request from Mountaya's web application, made signed in to it rather than with a key, whose session cannot be checked yet because too many sessions sent from the client's IP address have been refused within the minute: the session may be perfectly valid, which is why it is not a 401, and `Retry-After` names the seconds until the minute's window turns. */
  | "TOO_MANY_REQUESTS"
  /** No publishable key, a secret key sent in its place, or an unknown or revoked key, including any key of a canceled organization; or a session token that is absent, invalid, expired or minted for another key. */
  | "UNAUTHORIZED"
  /** One or more input fields were rejected. One entry is emitted per refused field, each carrying its own `path`. An input is checked in stages and a later stage runs only once the earlier ones pass, so correct what was reported and send again. */
  | "VALIDATION_FAILED";

/**
 * File format for a route or itinerary export. `FIT` and `TCX` additionally accept
 * an ExportVariant selecting the course or activity file type; supplying one for
 * any other format is rejected.
 *
 * Declared in the same order as `ExportFormat` on the REST surfaces, where the
 * same seven values are spelled in lowercase.
 */
export type ExportFormat =
  /** Comma-separated values (.csv), a flat coordinate table for spreadsheets and analysis. Lossy: segments, styling and metadata are not preserved, so a CSV export cannot be imported back. A name beginning with =, +, -, @, a tab or a carriage return, or with the full-width =, +, - or @, is prefixed with a single quote (') so a spreadsheet reads it as text. */
  | "CSV"
  /** Flexible and Interoperable Data Transfer (.fit), the native Garmin, Wahoo and Coros format. Accepts an ExportVariant. */
  | "FIT"
  /** GeoJSON FeatureCollection (.geojson), a standard format for geographic data. */
  | "GEOJSON"
  /** GPS Exchange Format (.gpx), compatible with most GPS devices and apps. */
  | "GPX"
  /** Keyhole Markup Language (.kml), the Google Earth and Maps interchange format. */
  | "KML"
  /** Compressed Keyhole Markup Language (.kmz), a zipped KML document. */
  | "KMZ"
  /** Training Center XML (.tcx), accepted by Garmin Connect, Strava and TrainingPeaks. Accepts an ExportVariant. A course's name is cut to the 15 characters the format allows, and a course point's to 10. */
  | "TCX";

/**
 * Which itinerary to prepare a download for, and in what file format.
 *
 * The itinerary must be one you can already read; nothing here widens access. Only
 * `format` and `variant` shape the file, so the same itinerary can be prepared
 * repeatedly in different formats without side effects. `variant` applies to the two
 * time-series formats only; supplying it with any other format is refused.
 */
export type ExportItineraryInput = {
  /** File format to export. */
  format: ExportFormat;
  /**
   * Identifier of the itinerary to export, a UUID in its canonical form of 36
   * characters with four hyphens. Any other value, the nil UUID included, is
   * refused with VALIDATION_FAILED at ["input", "id"].
   * Example: "0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21".
   */
  id: Scalars["ID"]["input"];
  /**
   * File type of a time-series export. Applies to FIT and TCX only: supplying it
   * with any other format is VALIDATION_FAILED at ["input", "variant"] rather than
   * ignored. Defaults to COURSE when omitted with FIT or TCX.
   */
  variant?: InputMaybe<ExportVariant> | undefined;
};

/** A prepared itinerary download. */
export type ExportItineraryResult = {
  /**
   * When the URL stops working, ten minutes after it was minted, as an RFC 3339
   * timestamp.
   * Example: "2026-07-28T12:10:00Z".
   */
  expiresAt: Scalars["DateTime"]["output"];
  /**
   * Suggested file name: the itinerary's name keeping only the letters a to z and A
   * to Z, the accented letters French uses (such as é, è, à, ç and œ), digits,
   * spaces, dots, underscores and hyphens, trimmed, or "export" when nothing is
   * left, followed by the extension for the requested format. A name written in
   * another script, such as Chinese or Japanese, therefore comes out as "export".
   * Example: "Tour du Mont-Blanc.gpx".
   */
  filename: Scalars["String"]["output"];
  /** Format the download is encoded in, echoed from the request. */
  format: ExportFormat;
  /**
   * Signed download URL. It is valid for ten minutes, may be fetched once or many
   * times within that window, and requires no further authentication.
   */
  url: Scalars["URL"]["output"];
};

/** File type of a time-series export, the distinction FIT and TCX draw natively. */
export type ExportVariant =
  /**
   * The same geometry as a completed workout, with timestamps synthesized from each
   * segment's planned start and estimated duration. The timeline only moves
   * forward: a segment's planned start is used when it comes after the previous
   * segment's end; otherwise the segment starts one second after it.
   */
  | "ACTIVITY"
  /**
   * A planned route a device can navigate turn by turn. The default when no
   * variant is named.
   */
  | "COURSE";

/** Input for a forward geocoding query. */
export type GeocodeInput = {
  /**
   * [minLongitude, minLatitude, maxLongitude, maxLatitude] bounding box to
   * restrict the search area: exactly four values, each minimum strictly below its
   * maximum, and each axis spanning at most 90 degrees. [0, 0, 0, 0] and an empty
   * list both mean no box.
   */
  bbox?: InputMaybe<Array<Scalars["Float"]["input"]>> | undefined;
  /**
   * Boolean-per-category filter applied to the geocoded place output. When
   * omitted, every category is allowed. It runs on the places the geocoder
   * returned for `limit`, so it can leave fewer than `limit`.
   */
  categories?: InputMaybe<PlaceCategoriesInput> | undefined;
  /**
   * [longitude, latitude] center used to bias ranking toward nearby results:
   * exactly two numbers, in range. [0, 0] and an empty list both mean no focus.
   * Example: [6.8712, 45.9231] to bias results around Chamonix.
   */
  focus?: InputMaybe<Array<Scalars["Float"]["input"]>> | undefined;
  /**
   * Language of the returned names. Only EN and FR are localized; any other
   * language reads English. Defaults to English when omitted.
   */
  language?: InputMaybe<Language> | undefined;
  /**
   * Layers to restrict results to, at most 10. When omitted, all layers are
   * eligible. Like `categories`, it runs on the places the geocoder returned for
   * `limit`, so it can leave fewer than `limit`, or none, even where more places
   * of those layers exist: POSTCODE does not narrow the geocoder's own search,
   * and POI and NATURAL narrow it only to the one set both belong to. Raise
   * `limit` when a narrow filter leaves too few.
   */
  layers?: InputMaybe<Array<GeocodeLayer>> | undefined;
  /**
   * Maximum number of places to return. Must be between 1 and 50; defaults to 10.
   * Omitting it returns at most the default rather than everything.
   */
  limit?: InputMaybe<Scalars["Int"]["input"]> | undefined;
  /**
   * User-typed search text. Must be between 1 and 200 characters after trimming
   * (VALIDATION_FAILED at ["input", "query"] otherwise).
   * Example: "Chamonix" or "Mont Blanc".
   */
  query: Scalars["String"]["input"];
};

/**
 * Geocoding result layer. Indicates the administrative or feature scope of a
 * geocoded place, ordered from coarsest (country) to finest (house, natural
 * feature).
 *
 * This is a different axis from PlaceCategory, and a Place carries both. The layer
 * is the scope the geocoder resolved to and is what `layers` filters on; the
 * category is the coarse kind of thing the result is and is what
 * PlaceCategoriesInput filters on. Only COUNTRY is spelled the same in both, and
 * even there the two answer different questions. Read them independently.
 */
export type GeocodeLayer =
  /** City, town, or village. */
  | "CITY"
  /** Country-level administrative boundary. */
  | "COUNTRY"
  /** County or department within a region. */
  | "COUNTY"
  /** District or neighborhood within a city. */
  | "DISTRICT"
  /** House or building address. */
  | "HOUSE"
  /** Natural feature such as a mountain, lake, or forest. */
  | "NATURAL"
  /** Point of interest. */
  | "POI"
  /** Postal code area. */
  | "POSTCODE"
  /** Region or state within a country. */
  | "REGION"
  /** Street or road. */
  | "STREET";

/** Result of a forward geocoding query. */
export type GeocodeResult = {
  /** Number of places returned: the length of `places`, at most `limit`. */
  count: Scalars["Int"]["output"];
  /** List of named places ordered by relevance. */
  places: Array<Place>;
};

/** Surface, way type, and steepness analysis result for a geometry. */
export type GeometryAnalysis = {
  /**
   * Route-level hazards the analyzed geometry crosses: tollways and
   * access-restricted ways. For `analyzeGeometry` this is the union over the whole
   * geometry, so a hazard anywhere along it raises the flag. Both flags are false
   * and both lists empty for the activities with no analysis (see surfaceInfo)
   * under `analyzeGeometry`, and when the activity cannot be routed at all.
   */
  advisories: RouteAdvisories;
  /**
   * Elevation summary over the analyzed geometry, including altitude bounds, total
   * elevation gain/loss, and gradient extremes.
   */
  elevation: ElevationSummary;
  /**
   * Elevation in meters above sea level, one value per vertex, in order: per input
   * coordinate for `analyzeGeometry`, and per vertex of the returned route geometry
   * for `directions` and `suggestions`. Lets the client build a 3D version of the
   * line for an elevation profile. A vertex beyond 85.0511 degrees of latitude,
   * north or south, lies past the elevation source's coverage: it reads 0, which
   * is no data rather than an altitude, and is left out of the ascent, descent,
   * altitude, gradient and slope figures, which describe the covered part alone.
   */
  elevations: Array<Scalars["Float"]["output"]>;
  /** Slope angle segments along the geometry in degrees, referencing coordinate indices. */
  slopeInfo: Array<SlopeInfo>;
  /**
   * Resolved travel speed segments along the geometry in km/h, referencing
   * coordinate indices.
   *
   * This is the per-stretch speed the duration was integrated over, so summing
   * each stretch's length divided by its value reproduces the duration exactly.
   * The model slows a climb, speeds a descent, and charges for a coarse surface or
   * a technical trail; an unanalysed stretch is charged for neither.
   */
  speedInfo: Array<SpeedInfo>;
  /**
   * Surface type segments along the geometry, referencing coordinate indices.
   * `analyzeGeometry` covers a stretch it has no data for, or one the routing
   * engine failed on (which `errors` then flags), with one UNKNOWN segment.
   * Empty for the activities that carry no surface, way type or trail difficulty
   * analysis: the four winter activities (BACKCOUNTRY_SKIING, SKI_TOURING,
   * CROSS_COUNTRY_SKIING and SNOWSHOE_WALKING).
   */
  surfaceInfo: Array<SurfaceInfo>;
  /**
   * Trail difficulty segments along the geometry, referencing coordinate indices.
   * Graded on the SAC hiking scale for walking activities and the mountain-biking
   * scale for cycling ones. `analyzeGeometry` covers a stretch it has no data for,
   * or one the routing engine failed on (which `errors` then flags), with one
   * UNKNOWN segment. Empty for the activities with no analysis (see
   * surfaceInfo), and on a route whose routing graph carries no trail-difficulty
   * data.
   */
  trailDifficultyInfo: Array<TrailDifficultyInfo>;
  /**
   * Way type segments along the geometry, referencing coordinate indices.
   * `analyzeGeometry` covers a stretch it has no data for, or one the routing
   * engine failed on (which `errors` then flags), with one UNKNOWN segment.
   * Empty for the activities with no analysis (see surfaceInfo).
   */
  wayTypeInfo: Array<WayTypeInfo>;
};

/** A single isochrone polygon with its associated range value and metadata. */
export type Isochrone = {
  /**
   * Area of the isochrone polygon in square meters. Null when the routing
   * provider did not report it for this polygon.
   */
  area?: Maybe<Scalars["Float"]["output"]> | undefined;
  /**
   * Center point of the isochrone as [longitude, latitude] (WGS 84). Null when the
   * routing provider reports no center for this isochrone: the value is forwarded
   * verbatim from the provider's response and is not reconstructed from the input
   * location, so its absence is reported as null rather than as an empty array.
   */
  center?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /** Polygon geometry of the isochrone. */
  geometry: Scalars["GeoJSON"]["output"];
  /**
   * How much of the theoretically reachable ground the isochrone actually
   * covers, from 0 to 1. The theoretical area is the circle the same travel
   * budget would cover with no network and no terrain in the way, so a value
   * near 1 means the network radiates freely from the origin and a low value
   * means it is constrained: a valley floor, a coastline, a single road out.
   * Null when the routing provider did not report it for this polygon.
   */
  reachFactor?: Maybe<Scalars["Float"]["output"]> | undefined;
  /**
   * The requested range value this polygon was computed for, in seconds or meters
   * as the input range type says.
   */
  value: Scalars["Float"]["output"];
};

/** Input for computing isochrones. */
export type IsochronesInput = {
  /**
   * Activity to use for routing. BACKCOUNTRY_SKIING has no routing, and
   * GRAVEL_BIKE and MOUNTAIN_BIKE are unavailable: all three are
   * VALIDATION_FAILED at ["input", "activity"].
   */
  activity: ActivitySlug;
  /**
   * Starting locations as [longitude, latitude] coordinate pairs (WGS 84), one
   * or two (none, or more than two, is VALIDATION_FAILED at
   * ["input", "locations"]). Each is exactly two numbers, a longitude between -180 and 180 and a
   * latitude between -90 and 90, and one that is not is VALIDATION_FAILED at
   * ["input", "locations", i]. Each location is placed on the activity's network
   * as a `directions` waypoint is, within the same radius (400 meters for most
   * activities) and on the ways the activity routes on, so a way it avoids, a
   * ferry line for one, never places it. A location no such way lies near is
   * VALIDATION_FAILED at ["input", "locations", i], one entry per such location:
   * a point in a lake or out at sea, for example.
   * Example: [[6.8712, 45.9231]] (single origin at Chamonix).
   */
  locations: Array<Array<Scalars["Float"]["input"]>>;
  /**
   * Range values in seconds (TIME) or meters (DISTANCE), one to six (none, or
   * more than six, is VALIDATION_FAILED at ["input", "range"]). Each is greater
   * than zero and at most 7,200 seconds or 25,000 meters, and one that is not is
   * VALIDATION_FAILED at ["input", "range", i]. Multiple values produce
   * concentric isochrones.
   * Example: [600, 1200, 1800] for 10, 20, 30 minute isochrones (TIME).
   * Example: [5000, 10000] for 5 km and 10 km isochrones (DISTANCE).
   */
  range: Array<Scalars["Float"]["input"]>;
  /**
   * Whether the range is expressed in time or distance.
   *
   * A TIME budget is measured with the routing engine's own travel-time model,
   * not the terrain-aware model behind `duration` on `directions`, `suggestions`
   * and `analyzeGeometry`, so an isochrone's edge and a route's duration are not
   * interchangeable figures.
   */
  rangeType: RangeType;
  /**
   * Travel speed in km/h, a finite number greater than 0 (anything else, NaN and
   * Infinity included, is VALIDATION_FAILED at ["input", "speed"]). When
   * provided, the time budget is stretched by the ratio of this pace to the
   * routing engine's own pace for the activity, 5 km/h for the activities on foot
   * and on skis and 20 km/h for ROAD_CYCLING, so the polygon covers the ground
   * this pace reaches within the requested range. The stretched budget is held to
   * the same 7,200 seconds as a range: a speed that takes any range value past it,
   * once multiplied by that ratio, is VALIDATION_FAILED at ["input", "speed"]. At
   * 10 km/h on foot, for example, every range value must be at most 3,600 seconds.
   * Only meaningful when rangeType is TIME: a distance range is speed-independent,
   * and pairing the two is VALIDATION_FAILED at ["input", "speed"].
   */
  speed?: InputMaybe<Scalars["Float"]["input"]> | undefined;
};

/** Result of an isochrones computation. */
export type IsochronesResult = {
  /**
   * List of computed isochrones: one per location and range value, in the order
   * the routing engine returns them. Read each one's `value` rather than relying
   * on its position.
   */
  isochrones: Array<Isochrone>;
};

/** Result of the itineraries target. */
export type ItinerariesResult = {
  /** Number of itineraries returned: the length of `itineraries`, at most `limit`. */
  count: Scalars["Int"]["output"];
  /** List of itinerary references ordered by relevance. */
  itineraries: Array<ItinerarySearchResult>;
};

/**
 * Which itinerary to read.
 *
 * The identifier is the only input: the whole itinerary is returned with its ordered
 * segments and waypoints, and there is no field selection or windowing to declare
 * here. An id you may not read answers NOT_FOUND rather than FORBIDDEN, so an
 * unknown id and an inaccessible one are indistinguishable by design.
 */
export type ItineraryInput = {
  /**
   * Identifier of the itinerary to read, a UUID in its canonical form of 36
   * characters with four hyphens. Any other value, the nil UUID included, is
   * refused with VALIDATION_FAILED at ["input", "id"].
   * Example: "0b6d1a4e-6d3f-4f7a-9c2e-1f0a5b8c3d21".
   */
  id: Scalars["ID"]["input"];
};

/** A single itinerary with its segments and waypoints. */
export type ItineraryResult = {
  /** Itinerary activity slug; null when no activity is assigned. */
  activitySlug?: Maybe<ActivitySlug> | undefined;
  /**
   * Total elevation gain across all of the itinerary's segments, in meters; null when
   * no segment contributes an ascent value.
   */
  ascent?: Maybe<Scalars["Int"]["output"]> | undefined;
  /** Free-text description of the itinerary. Null when it has none. */
  description?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Total distance across all of the itinerary's segments, in meters; null when no
   * segment contributes a distance value (for example the itinerary has no segments,
   * or none have been computed).
   */
  distance?: Maybe<Scalars["Float"]["output"]> | undefined;
  /** Number of segment groups on the itinerary. Always equals the length of `groups`. */
  groupCount: Scalars["Int"]["output"];
  /**
   * Segment groups defined on this itinerary, in no guaranteed order: key them by
   * `id` rather than by position. Flat rather than nested inside the segments: the
   * ordered segment chain stays the itinerary's primary structure, and each segment
   * points back at its group through `groupId`. Empty when the itinerary has no
   * groups.
   */
  groups: Array<ItinerarySegmentGroup>;
  /** Itinerary identifier. */
  id: Scalars["ID"]["output"];
  /**
   * Whether the itinerary is private. A private itinerary is served only to a key
   * of the organization that owns it; no other organization's key reaches it, even
   * with its id. A public one ('anyone with the link') is also served by id to any
   * other organization's key, as last published, but is never listed in another
   * organization's search results.
   */
  isPrivate: Scalars["Boolean"]["output"];
  /** Display name of the itinerary. */
  name: Scalars["String"]["output"];
  /**
   * Identifier of the organization that owns this itinerary. Null for a personal
   * itinerary, made from an individual account and owned by no organization.
   */
  organizationId?: Maybe<Scalars["ID"]["output"]> | undefined;
  /** Number of segments on the itinerary. Always equals the length of `segments`. */
  segmentCount: Scalars["Int"]["output"];
  /** Segments in itinerary order. */
  segments: Array<ItinerarySegment>;
  /** Number of waypoints on the itinerary. Always equals the length of `waypoints`. */
  waypointCount: Scalars["Int"]["output"];
  /** Waypoints in itinerary order. */
  waypoints: Array<ItineraryWaypoint>;
};

/** A lightweight itinerary reference returned by the itineraries target. */
export type ItinerarySearchResult = {
  /** Itinerary activity slug; null when no activity is assigned. */
  activitySlug?: Maybe<ActivitySlug> | undefined;
  /**
   * Total elevation gain across all of the itinerary's segments, in meters (the
   * sum of each segment's current ascent); null when no segment contributes an
   * ascent value (e.g. the itinerary has no segments).
   */
  ascent?: Maybe<Scalars["Int"]["output"]> | undefined;
  /**
   * Itinerary bounding box as [minLongitude, minLatitude, maxLongitude, maxLatitude];
   * null when not available.
   */
  bounds?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /** Free-text description of the itinerary. Null when it has none. */
  description?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Total distance across all of the itinerary's segments, in meters (the sum of
   * each segment's current distance); null when no segment contributes a distance
   * value (e.g. the itinerary has no segments).
   */
  distance?: Maybe<Scalars["Float"]["output"]> | undefined;
  /** Itinerary identifier. */
  id: Scalars["ID"]["output"];
  /**
   * Whether the itinerary is private. A private itinerary is served only to a key
   * of the organization that owns it; no other organization's key reaches it, even
   * with its id. A public one ('anyone with the link') is also served by id to any
   * other organization's key, as last published, but is never listed in another
   * organization's search results.
   */
  isPrivate: Scalars["Boolean"]["output"];
  /** Field that produced the match. */
  matchedField: MatchedField;
  /** Display name of the itinerary. */
  name: Scalars["String"]["output"];
  /**
   * Identifier of the organization that owns this itinerary. Null for a personal
   * itinerary, made from an individual account and owned by no organization.
   */
  organizationId?: Maybe<Scalars["ID"]["output"]> | undefined;
  /**
   * Relevance rank over the itinerary's name and description, always greater than 0,
   * higher being a better match; a match in the name weighs twice one in the
   * description. It orders the itineraries section of ONE response and nothing more.
   * The value comes from whichever of two ranking passes produced the match: a
   * full-text rank, which is unbounded above though in practice below 1, or, when
   * the full-text pass matches nothing and the query is at least two characters
   * long, a fuzzy similarity of the name alone, between 0.3 and 1, the match then
   * being in the name (`matchedField` is `NAME`). The two scales differ, so a score
   * is not comparable across responses, across targets, or against a fixed threshold.
   */
  score: Scalars["Float"]["output"];
  /**
   * Representative start coordinate as [longitude, latitude]; null when not
   * available.
   */
  start?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
};

/**
 * One segment of an itinerary: a single routed or drawn leg, with its geometry and
 * the elevation figures computed for it.
 */
export type ItinerarySegment = {
  /**
   * Altitude range along the segment in meters above sea level; null when the segment
   * carries no elevation data.
   */
  altitude?: Maybe<MetricRange> | undefined;
  /** Elevation gain along the segment in meters; null when unknown. */
  ascent?: Maybe<Scalars["Int"]["output"]> | undefined;
  /** Elevation loss along the segment in meters; null when unknown. */
  descent?: Maybe<Scalars["Int"]["output"]> | undefined;
  /** Free-text description of the segment. Null when it has none. */
  description?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Segment distance in meters; null when the segment has not been computed. */
  distance?: Maybe<Scalars["Float"]["output"]> | undefined;
  /** Segment duration in seconds; null when the segment has not been computed. */
  duration?: Maybe<Scalars["Float"]["output"]> | undefined;
  /**
   * GeoJSON Geometry object for the segment path; null when the segment has no
   * geometry yet. It is one of two shapes. A drawn segment is a bare LineString,
   * simplified and resampled to about one position every 50 m. A routed segment
   * is a GeometryCollection holding the routed LineString and a MultiPoint of
   * the waypoints it was routed through, and so is a drawn one when resampling
   * added positions between the vertices it was drawn with and those vertices
   * number fewer than its sample budget, one position per 50 m of its distance
   * plus two, never fewer than 400 and never more than 4,000: its MultiPoint
   * then holds the vertices drawn. A dense recorded track is therefore a bare
   * LineString even where resampling filled a gap in it. A collection of one
   * member is never sent.
   *
   * Each position is [longitude, latitude, altitude] once the segment's
   * elevation has been read, and [longitude, latitude] otherwise. To reason
   * about the ground the segment covers with terrainProfile or analyzeGeometry,
   * take the LineString, the geometry itself or the collection's LineString
   * member, and send its positions reduced to [longitude, latitude] as their
   * `coordinates`: both take exactly two numbers per position and at most
   * 10,000 positions, so a longer line is sent in parts.
   */
  geometry?: Maybe<Scalars["GeoJSON"]["output"]> | undefined;
  /**
   * Gradient range along the segment in degrees, positive uphill and negative
   * downhill; null when the segment carries no elevation data.
   */
  gradient?: Maybe<MetricRange> | undefined;
  /**
   * Identifier of the segment group this segment belongs to, matching an entry of the
   * itinerary's `groups`; null when the segment belongs to none. Grouping is
   * presentation only and never changes the segment itself.
   */
  groupId?: Maybe<Scalars["ID"]["output"]> | undefined;
  /** Segment identifier. */
  id: Scalars["ID"]["output"];
  /** Display name of the segment. Example: "Day 1". */
  name: Scalars["String"]["output"];
  /** Zero-based position of the segment within the itinerary's ordered chain. */
  position: Scalars["Int"]["output"];
};

/**
 * A named, colored grouping over a contiguous run of an itinerary's segments, so
 * several physically-separate segments read as one logical leg ("Day 1", "Stage 3").
 *
 * A group is presentation only. Its members are unchanged by grouping: each keeps its
 * own geometry, metrics, and position. The group overrides only the name, color, and
 * (when set) the speed shown for that run. Membership is carried on each member
 * segment's `groupId` rather than nested here.
 */
export type ItinerarySegmentGroup = {
  /**
   * Hex color code used to paint the whole run as one band. Always set, because a
   * group with no color would be indistinguishable from no group at all.
   */
  color: Scalars["String"]["output"];
  /** Group identifier. */
  id: Scalars["ID"]["output"];
  /** Display name of the group. Example: "Day 1". */
  name: Scalars["String"]["output"];
  /**
   * Travel speed in km/h applied to the whole run when computing the displayed
   * duration; null means no override, so each member keeps its own speed and the run's
   * duration is the sum of its members'.
   */
  speed?: Maybe<Scalars["Float"]["output"]> | undefined;
};

/** One waypoint of an itinerary: a single point along it. */
export type ItineraryWaypoint = {
  /**
   * Services and facilities available at this waypoint, in no particular order and
   * without duplicates. Empty when none are declared, never null, so it can be
   * iterated unconditionally.
   */
  amenities: Array<WaypointAmenity>;
  /** How to reach the place this waypoint marks; null when the waypoint carries no contact detail. */
  contact?: Maybe<WaypointContact> | undefined;
  /** Free-text description of the waypoint. Null when it has none. */
  description?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Waypoint identifier. */
  id: Scalars["ID"]["output"];
  /** Photos and external links; null when none are attached, so a non-null value carries at least one of the two lists. */
  media?: Maybe<WaypointMedia> | undefined;
  /**
   * Display name of the waypoint. Null only for a POINT, a standalone marker, which
   * may be unnamed; a POI, a point of interest, always carries one.
   */
  name?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Waypoint location as [longitude, latitude] (WGS 84); null when the waypoint has
   * no geometry.
   */
  point?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /** Zero-based position of the waypoint within the itinerary's ordered chain. */
  position: Scalars["Int"]["output"];
  /**
   * Customer-defined fields, in the order they should be shown. Keys are unique
   * within a waypoint. Null when the waypoint defines none. The empty case is
   * carried as null rather than as an empty list, so check for null before
   * iterating.
   */
  properties?: Maybe<Array<WaypointProperty>> | undefined;
  /** Cut-off and planned stop; null when the waypoint carries no timing. */
  timing?: Maybe<WaypointTiming> | undefined;
};

/**
 * User-facing locale code. Determines the language of localized strings returned
 * by the API.
 */
export type Language =
  /** German. */
  | "DE"
  /** English. */
  | "EN"
  /** Spanish. */
  | "ES"
  /** French. */
  | "FR"
  /** Italian. */
  | "IT"
  /** Japanese. */
  | "JA"
  /** Chinese (Simplified). */
  | "ZH";

/**
 * Maneuver type for a turn-by-turn direction step, derived from the routing
 * engine's instruction analysis. Clients template localized instruction text from
 * this type plus the step's name.
 */
export type ManeuverType =
  /** Continue straight. */
  | "CONTINUE"
  /** Depart from the start. */
  | "DEPART"
  /** Enter a roundabout. */
  | "ENTER_ROUNDABOUT"
  /** Exit a roundabout. */
  | "EXIT_ROUNDABOUT"
  /** Arrive at the destination. */
  | "GOAL"
  /** Keep left. */
  | "KEEP_LEFT"
  /** Keep right. */
  | "KEEP_RIGHT"
  /** Sharp left. */
  | "SHARP_LEFT"
  /** Sharp right. */
  | "SHARP_RIGHT"
  /** Slight left. */
  | "SLIGHT_LEFT"
  /** Slight right. */
  | "SLIGHT_RIGHT"
  /** Turn left. */
  | "TURN_LEFT"
  /** Turn right. */
  | "TURN_RIGHT"
  /** Unknown or unclassified maneuver. */
  | "UNKNOWN"
  /** Make a U-turn. */
  | "UTURN";

/**
 * Field on a searchable entity that matched a search query. Used by full-text
 * search to indicate which property produced the match.
 */
export type MatchedField =
  /** The entity's description field matched the query. */
  | "DESCRIPTION"
  /** The entity's name field matched the query. */
  | "NAME";

/** Input for computing a time-distance matrix. */
export type MatrixInput = {
  /**
   * Activity to use for routing. BACKCOUNTRY_SKIING has no routing, and
   * GRAVEL_BIKE and MOUNTAIN_BIKE are unavailable: all three are
   * VALIDATION_FAILED at ["input", "activity"].
   */
  activity: ActivitySlug;
  /**
   * Indices of locations to use as destinations. When omitted, all locations are
   * used. At most 50 (more is VALIDATION_FAILED at ["input", "destinations"]).
   * Each must be the index of one of the locations, and one that is not is
   * VALIDATION_FAILED at ["input", "destinations", i]. A repeated index is
   * accepted.
   * Example: [0] to compute only from all locations to the first one.
   */
  destinations?: InputMaybe<Array<Scalars["Int"]["input"]>> | undefined;
  /**
   * Locations as [longitude, latitude] coordinate pairs (WGS 84), 2 to 50 (fewer
   * or more is VALIDATION_FAILED at ["input", "locations"]). Each is exactly two
   * numbers, a longitude between -180 and 180 and a latitude between -90 and 90,
   * and one that is not is VALIDATION_FAILED at ["input", "locations", i]. No two
   * locations may lie more than 20 km apart in a straight line, and a matrix two
   * of whose locations do is VALIDATION_FAILED at ["input", "locations"]: past
   * that span the routing engine cannot search between them. A location the
   * routing engine cannot place on the network answers its pairs null rather
   * than failing, and so does a location on ways no other location connects to,
   * an enclosed site for one: its pairs with the rest of the network are null, as
   * no route joins them, and the pairs between two locations on the same enclosed
   * site are answered. A matrix of many locations over a dense network, whose
   * search the engine cannot hold at once, is computed one source at a time and
   * answered exactly as the whole matrix would have been, recorded as one request
   * with the elements asked for, null cells included; one holding such an
   * enclosed location takes a few seconds more, and under load the engine is
   * waited for within the request's time budget. Any failure of the engine within those
   * bounds is INTERNAL_ERROR, never the caller's to fix: a ceiling of its own set
   * below them, or a source whose own search it cannot hold either.
   * Example: [[6.8694, 45.9237], [6.9271, 45.9822], [6.7997, 45.8906]] (Chamonix, Argentière, Les Houches).
   */
  locations: Array<Array<Scalars["Float"]["input"]>>;
  /**
   * Metrics to compute. At least one metric is required (an empty list is
   * VALIDATION_FAILED at ["input", "metrics"]).
   */
  metrics: Array<MatrixMetric>;
  /**
   * Indices of locations to use as sources. When omitted, all locations are used.
   * At most 50 (more is VALIDATION_FAILED at ["input", "sources"]). Each must be
   * the index of one of the locations, and one that is not is VALIDATION_FAILED
   * at ["input", "sources", i]. A repeated index is accepted.
   * Example: [0] to compute only from the first location to all others.
   */
  sources?: InputMaybe<Array<Scalars["Int"]["input"]>> | undefined;
};

/** Metric type for matrix computation. */
export type MatrixMetric =
  /** Distance in meters. */
  | "DISTANCE"
  /** Duration in seconds. */
  | "DURATION";

/**
 * Result of a matrix computation.
 *
 * These two grids are the only sparse lists in this schema. Everywhere else a
 * list of non-null elements is exactly that; here an inner value may be null,
 * because a pair with no route between it has no number to report. A client
 * that has generalized "lists here are never sparse" will get these wrong, so
 * check each cell before using it.
 */
export type MatrixResult = {
  /**
   * Distance grid in meters, one row per source and one column per destination:
   * the routing engine's own figures, with no geometry returned to measure them
   * against. Null inner values indicate unreachable pairs. Only present when
   * DISTANCE metric is requested.
   */
  distances?: Maybe<Array<Array<Maybe<Scalars["Float"]["output"]>>>> | undefined;
  /**
   * Duration grid in seconds, one row per source and one column per destination.
   * These are the routing engine's own estimates: they take no `speed` and do not
   * use the terrain-aware model behind `duration` on `directions`, `suggestions`
   * and `analyzeGeometry`, so they are not comparable with it. Null inner values
   * indicate unreachable pairs. Only present when DURATION metric is requested.
   */
  durations?: Maybe<Array<Array<Maybe<Scalars["Float"]["output"]>>>> | undefined;
};

/** A minimum/maximum range. Units depend on the context in which it is used. */
export type MetricRange = {
  /** Upper bound of the range. */
  max: Scalars["Float"]["output"];
  /** Lower bound of the range. */
  min: Scalars["Float"]["output"];
};

/** Reference to an OpenStreetMap feature with the matched tag. */
export type OsmRef = {
  /** OpenStreetMap identifier of the feature. */
  id: Scalars["ID"]["output"];
  /** Matched OSM tag key. Example: "place" or "highway". */
  key: Scalars["String"]["output"];
  /** Primitive kind of the feature: node, way, or relation. */
  type: OsmType;
  /** Matched OSM tag value. Example: "city" or "residential". */
  value: Scalars["String"]["output"];
};

/** A single OpenStreetMap tag attached to a feature. */
export type OsmTag = {
  /** OSM tag key. Example: "ele" or "name:fr". */
  key: Scalars["String"]["output"];
  /** OSM tag value. Example: "4810" or "Mont Blanc". */
  value: Scalars["String"]["output"];
};

/**
 * OpenStreetMap primitive type identifying how a feature is represented in the
 * OSM data model.
 */
export type OsmType =
  /** OSM node (a single point with coordinates). */
  | "NODE"
  /** OSM relation (a grouping of nodes, ways, or other relations). */
  | "RELATION"
  /** OSM way (an ordered list of nodes forming a line or polygon). */
  | "WAY";

/** A single point-of-interest result. */
export type Poi = {
  /** Canonical POI category mapped from the underlying OSM tags. */
  category: PoiCategory;
  /** City the POI belongs to. Null when not available. */
  city?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * ISO 3166-1 alpha-2 country code, e.g. "FR" or "BE". Null when the
   * upstream geocoder did not resolve admin context.
   */
  country?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Localized display name of the POI's country. Null when not available. */
  countryName?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Distance in meters from the buffered geometry itself, measured to its nearest
   * edge rather than its nearest vertex, and 0 for a POI inside a Polygon (outside
   * its holes). Only set when the query used a buffered area.
   */
  distanceMeters?: Maybe<Scalars["Float"]["output"]> | undefined;
  /**
   * Elevation in meters above sea level, read from the OSM "ele" tag. Often null:
   * present only where the place data carries that tag.
   */
  elevation?: Maybe<Scalars["Float"]["output"]> | undefined;
  /** Localized display name. */
  name: Scalars["String"]["output"];
  /** Reference to the underlying OpenStreetMap feature. */
  osm: OsmRef;
  /** Centroid as [longitude, latitude]. */
  point: Array<Scalars["Float"]["output"]>;
  /** Administrative region or state the POI belongs to (e.g. Haute-Savoie). Null when not available. */
  region?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Selected OSM tags useful for UI rendering, present only where the place data
   * carries them. Not exhaustive, and often empty.
   */
  tags: Array<OsmTag>;
};

/**
 * Point-of-interest category. Classifies POIs surfaced by search and on the
 * map by their primary outdoor function.
 *
 * Six members (VIEWPOINT, PARKING, TOILETS, SHELTER, CABLE_CAR and
 * ACCOMMODATION) are spelled the same as members of WaypointAmenity, and the
 * two are not interchangeable. This enum says what a place *is*; WaypointAmenity
 * says what a waypoint *offers*. A hut POI is HUT here and may offer
 * ACCOMMODATION there. Do not map one enum onto the other by name.
 */
export type PoiCategory =
  /** Hotel, hostel, guest house, or chalet. */
  | "ACCOMMODATION"
  /** Airport or airfield. */
  | "AIRPORT"
  /** Bus station or major bus stop. */
  | "BUS_STATION"
  /** Cable car, gondola, or chairlift station. */
  | "CABLE_CAR"
  /** Cafe or coffee shop. */
  | "CAFE"
  /** Campsite or camping pitch. */
  | "CAMPSITE"
  /** Caravan or camper site. */
  | "CARAVAN_SITE"
  /** Hospital. */
  | "HOSPITAL"
  /** Mountain hut or refuge providing shelter and meals. */
  | "HUT"
  /** Parking area for vehicles, often at a trailhead. */
  | "PARKING"
  /** Mountain pass or col between valleys. */
  | "PASS"
  /** Mountain summit or peak. */
  | "PEAK"
  /** Pharmacy or chemist. */
  | "PHARMACY"
  /** Restaurant serving meals. */
  | "RESTAURANT"
  /** Bivouac shelter or emergency refuge with no staff. */
  | "SHELTER"
  /** Supermarket or grocery store. */
  | "SUPERMARKET"
  /** Public toilets. */
  | "TOILETS"
  /** Train station. */
  | "TRAIN_STATION"
  /** Scenic viewpoint or panorama spot. */
  | "VIEWPOINT"
  /** Drinkable water source such as a spring or fountain. */
  | "WATER_SOURCE";

/**
 * Publishable-key scope that can authorize a Data API field, as declared by the
 * @pkeyScope directive. The two are alternatives, never a pair: a key reaches this
 * API directly with DATA, or through Mountaya's MCP server with MCP, and holding
 * one grants nothing about the other.
 */
export type PkeyScope =
  /** Query this API directly, sending the key and a session token yourself. */
  | "DATA"
  /** Reach this API through Mountaya's MCP server. */
  | "MCP";

/**
 * A single geocoded place result. Coordinates are GeoJSON-shaped arrays
 * (longitude before latitude).
 */
export type Place = {
  /**
   * Optional extent as [minLongitude, minLatitude, maxLongitude, maxLatitude].
   * Null when no bounds are known.
   */
  bounds?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /**
   * Canonical category for this place. Drives category-specific UI and is the
   * dimension along which PlaceCategoriesInput filters geocoding output.
   */
  category: PlaceCategory;
  /** City name. Null when the upstream geocoder did not resolve administrative context for this result. */
  city?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * ISO 3166-1 alpha-2 country code. Example: "FR".
   * Null when the upstream geocoder did not resolve administrative context for this result.
   */
  country?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Localized country display name. Null when the upstream geocoder did not resolve administrative context for this result. */
  countryName?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Administrative county or department. Null when the upstream geocoder did not resolve administrative context for this result. */
  county?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Building number on the street. Null unless the result resolved to a
   * specific address.
   */
  houseNumber?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Single-line label built from the house number and street, the city (or the
   * district when there is no city), the region and the country, in that order,
   * leaving out any the place does not carry.
   */
  label: Scalars["String"]["output"];
  /** Canonical geocoding layer for this place. */
  layer: GeocodeLayer;
  /** Localized display name. */
  name: Scalars["String"]["output"];
  /** Reference to the underlying OpenStreetMap feature. */
  osm: OsmRef;
  /** Centroid as [longitude, latitude]. */
  point: Array<Scalars["Float"]["output"]>;
  /**
   * Postal code. Null when the result is coarser than a postcode, or the
   * upstream geocoder did not resolve one.
   */
  postcode?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Administrative region or state. Null when the upstream geocoder did not resolve administrative context for this result. */
  region?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Street name. Null unless the result resolved to a street or an address
   * on one.
   */
  street?: Maybe<Scalars["String"]["output"]> | undefined;
};

/**
 * Boolean-per-category filter applied to geocoded place output. Each field
 * defaults to true, so omitting the input yields raw geocoder results, which is
 * useful for agentic workflows and third-party API consumers. An interactive map
 * UI flips categories to false to drop ones it does not want surfaced.
 */
export type PlaceCategoriesInput = {
  /** Include addresses like streets, house numbers, and postcodes. Defaults to true. */
  address?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Include administrative boundaries like regions, counties, departments, districts, and localities. Defaults to true. */
  administrativeArea?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Include amenities like cafes, restaurants, shops, tourist attractions, and leisure venues. Defaults to true. */
  amenity?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Include country-level results such as France or Switzerland. Defaults to true. */
  country?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Include natural features like mountain peaks, lakes, glaciers, rivers, and forests. Defaults to true. */
  naturalFeature?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Include the catch-all bucket for places that do not fit any of the other categories. Defaults to true. */
  other?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Include populated places like cities, towns, villages, hamlets, and suburbs. Defaults to true. */
  populatedPlace?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Include transit stations like train stations, bus terminals, airports, and cable car stations. Defaults to true. */
  transitStation?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
};

/**
 * Coarse classification of a geocoded place. Used both as a response field
 * on Place (clients can render category-specific UI) and as the dimension
 * along which PlaceCategoriesInput filters forward / reverse geocoding
 * output.
 *
 * This is a different axis from GeocodeLayer, and a Place carries both: the layer
 * is the scope the geocoder resolved to, this is the coarse kind of thing the
 * result is. Only COUNTRY is spelled the same in both. Read them independently.
 */
export type PlaceCategory =
  /** Addresses like streets, house numbers, and postcodes. */
  | "ADDRESS"
  /** Administrative boundaries like regions, counties, departments, districts, and localities. */
  | "ADMINISTRATIVE_AREA"
  /** Amenities like cafes, restaurants, shops, tourist attractions, and leisure venues. */
  | "AMENITY"
  /** Country-level results such as France or Switzerland. */
  | "COUNTRY"
  /** Natural features like mountain peaks, lakes, glaciers, rivers, and forests. */
  | "NATURAL_FEATURE"
  /** Catch-all for places that do not fit any of the other categories. */
  | "OTHER"
  /** Populated places like cities, towns, villages, hamlets, and suburbs. */
  | "POPULATED_PLACE"
  /** Transit stations like train stations, bus terminals, airports, and cable car stations. */
  | "TRANSIT_STATION";

/** Input for a points-of-interest query. */
export type PoisInput = {
  /**
   * [minLongitude, minLatitude, maxLongitude, maxLatitude] bounding box to
   * restrict the search area: exactly four values, each minimum strictly below its
   * maximum, and each axis spanning at most 90 degrees. Mutually exclusive with
   * buffered: sending both is VALIDATION_FAILED at ["input", "bbox"].
   * [0, 0, 0, 0] and an empty list both mean no box.
   */
  bbox?: InputMaybe<Array<Scalars["Float"]["input"]>> | undefined;
  /**
   * Polyline or polygon geometry expanded by a buffer in meters. Mutually
   * exclusive with bbox. POIs are returned only when within the buffer and
   * annotated with their distance to the geometry.
   *
   * A buffered area is asked as the bounding box around it, which the geocoder
   * ranks and caps at `limit` before the buffer is applied: along a long or
   * diagonal line, most of that box lies outside the buffer, and the answer can
   * hold fewer POIs than the area does. Ask for the buffered area in shorter
   * parts to cover it in full.
   */
  buffered?: InputMaybe<BufferedAreaInput> | undefined;
  /** POI categories to include. Required. Between 1 and 20 categories. */
  categories: Array<PoiCategory>;
  /**
   * Language used to bias the result names. Defaults to English when omitted. Only
   * EN and FR are localized; any other language reads English.
   */
  language?: InputMaybe<Language> | undefined;
  /**
   * Maximum number of POIs to return. Must be between 1 and 50; defaults to 50, the
   * ceiling itself, because a POI sweep of an area is normally wanted whole.
   */
  limit?: InputMaybe<Scalars["Int"]["input"]> | undefined;
};

/** Result of a points-of-interest query. */
export type PoisResult = {
  /** Number of POIs returned: the length of `pois`, at most `limit`. */
  count: Scalars["Int"]["output"];
  /**
   * List of POIs ordered by relevance. A buffered area does not reorder them by
   * distance: read each one's `distanceMeters`.
   */
  pois: Array<Poi>;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type Query = {
  /**
   * Analyze surface and way type of an existing geometry. An analysis the routing
   * engine failed on in part is answered as `analysis` states.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  analyzeGeometry: AnalyzeGeometryResult;
  /**
   * Compute directions between waypoints for a given activity.
   * Returns one or more routes with distance, duration, geometry, and analysis.
   *
   * A waypoint the routing engine cannot route is refused as `waypoints` states,
   * and every other failure of the engine is INTERNAL_ERROR.
   * BACKCOUNTRY_SKIING has no routing at all, and GRAVEL_BIKE and MOUNTAIN_BIKE
   * are unavailable: all three are VALIDATION_FAILED at ["input", "activity"].
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  directions: DirectionsResult;
  /**
   * Prepare a download of an itinerary in a route file format.
   *
   * It returns a short-lived signed URL rather than the file itself. The bytes of a
   * GPX or FIT are of no use to an assistant reading a response, and inlining them
   * would spend the whole reply on a payload nobody reads; a URL can be handed
   * straight to the user or fetched by a client that wants the file.
   *
   * What may be exported is what `itinerary` serves. An itinerary of your key's
   * own organization, public or private, is exported as its current draft under
   * a session token naming a member, provided the organization holds Map
   * Publishing: the draft of an organization whose agreement does not include it
   * is refused with PAYMENT_REQUIRED, and no URL is minted. Under a session token
   * minted without `user_id`, such as the one an Embedded Studio's read-only
   * viewer runs on, your own organization's itinerary, public or private, is
   * exported as it was last published instead, never as its draft: one never
   * published or taken down, or whose organization's agreement does not include
   * Map Publishing, answers NOT_FOUND. The token Mountaya's MCP server holds for
   * its own requests is the one exception, and exports the draft.
   * Another organization's public itinerary is exported as it was last
   * published, and one that organization has never published, or has taken down,
   * answers NOT_FOUND, as does one whose organization's agreement does not include
   * Map Publishing. An id no itinerary carries and an itinerary your key may not read
   * both answer NOT_FOUND.
   *
   * The URL names one itinerary in one format and nothing else, and stops working
   * ten minutes after it is minted. Every download checks again that the itinerary
   * is still served to the organization the URL was minted for, so a link to
   * another organization's itinerary stops working once that itinerary is made
   * private or taken down, or its organization's agreement stops including Map
   * Publishing. The URL also names the key that minted it, and every download
   * checks again that this key is still active and still of that organization:
   * revoking the key ends every URL it minted. A URL minted under a session token
   * naming a member is downloaded as that member only while they remain one: once
   * they are removed from the organization, the download is served what a URL
   * minted under a session token minted without `user_id` is, the itinerary as it
   * was last published, and 404 when it has no publication. Downloads beyond 60 a
   * minute from one address, an IPv6 address counted by its /64 prefix, answer
   * 429, and so do downloads beyond 6,000 a minute of the URLs one organization's
   * keys minted, or beyond 3,000 a minute of the URLs one person signed in to
   * Mountaya's web application minted, counted once a link is known to be genuine
   * and before the file is rendered. An expired or altered link, or one whose key has been revoked,
   * answers 404. The refusal a mint gives for the itinerary itself is given again by the
   * download when it has come to apply since, as it is rather than as that 404: a
   * plain 402 PAYMENT_REQUIRED for a draft whose organization does not hold Map
   * Publishing. Nothing is stored: this creates no share and leaves no state behind.
   *
   * A personal itinerary, made from an individual account and owned by no
   * organization, is never exported and no URL is minted: your key reads it as
   * published, as it reads another organization's public itinerary, and a personal
   * itinerary is never published, so it answers NOT_FOUND, public or private, like
   * any other itinerary your key may not read.
   *
   * An itinerary of more than 500,000 positions, every position of its segments'
   * geometry, the vias of its routed lines included, plus one per waypoint, is
   * more than one answer carries: it is refused with PAYLOAD_TOO_LARGE at
   * ["input"], naming none of its fields, and no URL is minted. The positions are
   * counted over the whole itinerary, after every other refusal, NOT_FOUND
   * included, and the download refuses it the same way, with a 413, once the
   * itinerary has grown past that since the URL was minted.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  exportItinerary: ExportItineraryResult;
  /**
   * Forward geocode a free-text query into a list of named places. Returns
   * cities, regions, natural features, and addresses ranked by relevance.
   *
   * Every parameter the geocoder is asked with is checked or built by this API, so
   * a failure of the geocoder, its refusal of a request included, is
   * INTERNAL_ERROR, never the caller's to fix.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  geocode: GeocodeResult;
  /**
   * Compute isochrones (reachability polygons) from one or more locations for a
   * given activity. Returns polygons representing areas reachable within the
   * specified range.
   *
   * The input's own bounds (one or two locations, one to six ranges, each range
   * at most 7,200 seconds or 25,000 meters, and a speed that stretches no time
   * range past 7,200 seconds) are checked first, each refusal at the field it
   * names, and then each location is placed on the activity's network, as
   * `locations` states. Any failure of the routing engine after that is
   * INTERNAL_ERROR, a ceiling of its own set below these bounds included.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  isochrones: IsochronesResult;
  /**
   * Read a single itinerary by identifier, with its ordered segments and waypoints.
   *
   * What is served depends on who owns it. An itinerary of your key's own
   * organization, public or private, is served as its current draft under a
   * session token naming a member. Under a session token minted without
   * `user_id`, such as the one an Embedded Studio's read-only viewer runs on, it
   * is served as it was last published, exactly as a bare publishable key is
   * served it on the Map Studio API, and one never published, taken down, or
   * whose organization's agreement does not include Map Publishing answers
   * NOT_FOUND; the token Mountaya's MCP server holds for its own requests is the
   * one exception, and is served the draft. Another organization's public
   * itinerary ('anyone with the link') is served as it was last published, and
   * one that organization has never published answers NOT_FOUND, as does one
   * whose organization's agreement does not include Map Publishing;
   * another organization's private itinerary is never served. A
   * personal itinerary, made from an individual account and owned by no
   * organization, is readable only when it is public, and then exactly like
   * another organization's public itinerary. An id no itinerary carries and an
   * itinerary you may not read both answer NOT_FOUND, so the answer never confirms
   * that an id exists.
   *
   * An itinerary of more than 500,000 positions, every position of its segments'
   * geometry, the vias of its routed lines included, plus one per waypoint, is
   * more than one answer carries: it is refused with PAYLOAD_TOO_LARGE at
   * ["input"], naming none of its fields, as `exportItinerary` refuses it. The
   * positions are counted over the whole itinerary before anything is loaded,
   * whatever the selection asks for, and the refusal comes after every other,
   * NOT_FOUND included. Within that ceiling, the geometry and the points are
   * decoded only when the selection asks for them, which changes nothing in what
   * is answered.
   *
   * This is the companion to the itineraries target of `search`, which returns
   * references only. Pair it with `terrainProfile` or `analyzeGeometry` to answer
   * questions about the ground a saved route actually covers, sending a segment's
   * LineString positions reduced to [longitude, latitude], as
   * `ItinerarySegment.geometry` describes.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  itinerary: ItineraryResult;
  /**
   * Compute a time-distance matrix between locations for a given activity.
   * Returns duration and/or distance grids between all source-destination pairs.
   *
   * The costs are the routing engine's over its whole network: unlike
   * `directions`, they do not leave out the ways an activity avoids, so a cost may
   * cross a ferry, a ford or steps the activity's own route would not take. Use
   * `directions` for a route exact to the activity.
   *
   * A matrix whose search the routing engine cannot hold at once, many locations
   * over a dense network, is computed one source at a time and answered exactly
   * as the whole matrix, recorded as one request, in a few seconds more (see
   * `locations`).
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  matrix: MatrixResult;
  /**
   * List points-of-interest matching one or more categories inside a bounding
   * box or a buffered geometry. Returns POIs ranked by relevance and, when a
   * buffered area is provided, annotated with their distance to the geometry.
   * Neither area is required: with neither, the categories are looked up with no
   * geographic filter.
   *
   * `limit` caps what the geocoder is asked for, and a POI outside the buffered
   * area, or a feature that maps to no POI category, is dropped after that, so
   * fewer than `limit` POIs can come back (see `buffered`).
   *
   * Every parameter the geocoder is asked with is checked or built by this API, so
   * a failure of the geocoder, its refusal of a request included, is
   * INTERNAL_ERROR, never the caller's to fix.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  pois: PoisResult;
  /**
   * Reverse geocode a [longitude, latitude] point into a list of named places.
   * Returns the place closest to the point, optionally constrained by layer or
   * radius. A failure of the geocoder, its refusal of a lookup included, is
   * INTERNAL_ERROR, never the caller's to fix.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  reverseGeocode: ReverseGeocodeResult;
  /**
   * Unified full-text search across geocoded places, POIs, ways, and Mountaya
   * entities (itineraries, collections, zones).
   *
   * Each enabled target runs on its own: a failed target leaves its section null
   * and adds an entry to `errors`, and `SearchResult` says how a failure is
   * answered and counted. A malformed `focus` or `bbox` fails the request. A feature
   * found by more than one of places, pois and ways is returned once, in `ways`
   * first, then `pois`.
   *
   * The entity targets list your key's own organization's entities only, never
   * another organization's or a personal one. A session token naming a member
   * lists them public and private, an itinerary or a zone as its draft. A
   * session token minted without `user_id` lists what a bare publishable key
   * lists: public itineraries and zones currently published, each as last
   * published, and public collections. The token Mountaya's MCP server holds
   * lists as a member's does.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope through
   * Mountaya's MCP server, and a session token.
   */
  search: SearchResult;
  /**
   * Generate route suggestions matching distance constraints for a given
   * activity. Returns multiple route candidates with elevation data, allowing
   * the client to select based on elevation gain, distance, or shape preference.
   *
   * Suggested routes NEVER cross a tollway or an access-restricted way. There is
   * no opt-out: proposing somewhere to go is a different act from a user
   * deliberately routing across such a way, which `directions` still allows. Every
   * candidate's `analysis.advisories` therefore reports no hazard. A request no
   * candidate survives fails as `start` states, and `routes` says when fewer come
   * back than were asked for.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  suggestions: SuggestionsResult;
  /**
   * Sample the surface over a rectangular grid inside a bounding box, for area
   * reconnaissance: finding high ground, a steep band, or a slope facing a given
   * direction before routing through it.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  terrainGrid: TerrainGridResult;
  /**
   * Sample the surface along a geometry at a fixed interval, producing an elevation
   * profile as data. Use it to answer how steep a route is and where the hard
   * sections sit.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  terrainProfile: TerrainProfileResult;
  /**
   * Sample elevation, slope, and aspect at standalone [longitude, latitude] points.
   * Use it for readings at known coordinates; for an existing line use terrainProfile,
   * and to search an area for features you have not located use terrainGrid.
   *
   * Requires a publishable key with the DATA scope, or with the MCP scope when the
   * call arrives through Mountaya's MCP server, and a session token.
   */
  terrainSamples: TerrainSamplesResult;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryAnalyzeGeometryArgs = {
  input: AnalyzeGeometryInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryDirectionsArgs = {
  input: DirectionsInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryExportItineraryArgs = {
  input: ExportItineraryInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryGeocodeArgs = {
  input: GeocodeInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryIsochronesArgs = {
  input: IsochronesInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryItineraryArgs = {
  input: ItineraryInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryMatrixArgs = {
  input: MatrixInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryPoisArgs = {
  input: PoisInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryReverseGeocodeArgs = {
  input: ReverseGeocodeInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QuerySearchArgs = {
  input: SearchInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QuerySuggestionsArgs = {
  input: SuggestionsInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryTerrainGridArgs = {
  input: TerrainGridInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryTerrainProfileArgs = {
  input: TerrainProfileInput;
};

/**
 * Mountaya Data API: geospatial routing and analysis for outdoor activities.
 *
 * Compute directions between waypoints, generate route suggestions matching
 * distance constraints, analyze surface and slope of existing geometry, compute
 * time-distance matrices, and generate reachability isochrones.
 *
 * All coordinates use [longitude, latitude] (WGS 84). Distances are in meters,
 * durations in seconds, elevations in meters above sea level, gradients in degrees.
 *
 * `speed` is the one exception: it is in km/h, on this surface and on the REST
 * surfaces alike, because that is the unit a traveller states a pace in. So it does
 * not compose with the other two: `distance / speed` mixes meters with km/h and is
 * out by a factor of 3.6. Convert first, or read `duration`, which is already the
 * answer that division is reaching for.
 *
 * A route's distance is the planimetric length of the geometry returned beside it:
 * the great-circle sum over that geometry's [longitude, latitude] vertices, with
 * elevation ignored. Measuring the geometry yourself reproduces the value, and
 * routes computed different ways are directly comparable. Two distances are the
 * routing engine's own figures instead: a turn-by-turn step's, which is the
 * engine's length for the step rescaled onto the measured route, and a `matrix`
 * cell's, which comes with no geometry to measure.
 *
 * Thirteen enums here also exist on the REST surfaces with the same members:
 * ActivitySlug, ExportFormat, ExportVariant, Language, ManeuverType, RangeType,
 * SurfaceType, TrailDifficultyType, WaypointAmenity, WaypointPropertyFormat,
 * WayType, ZoneLevel and ZoneMode. Each surface spells them idiomatically,
 * SCREAMING_SNAKE here and kebab-case there, and one transform maps every member
 * of all thirteen: lowercase it and turn each underscore into a hyphen. So
 * COMPACTED_GRAVEL is "compacted-gravel" and HIKING_AND_TRAIL is
 * "hiking-and-trail" on REST.
 *
 * Endpoint: POST https://data.mountaya.com/graphql. There is no separate sandbox
 * host; a test organization on this host is how you test.
 *
 * Authentication: every request carries a publishable key (pk_) and a session
 * token. Send the key in the X-API-Key header and the token in the
 * X-Session-Token header, or, for a request that cannot set headers, in the
 * publishable_key and session_token query parameters, the same forms the Tile
 * API accepts. The header wins when both are sent, and a query parameter that is
 * present but does not carry its credential's prefix (pk_ for the key, sess_ for
 * the token) is a 401, never read as absent; an empty one counts as absent, as an
 * empty header does. A session token is minted from a SECRET key by the Map Studio
 * API's postSession operation (POST https://api.mountaya.com/v1/sessions), is
 * accepted only beside the publishable key it was minted for, and is valid for at
 * most five minutes: read the `expires_at` postSession returns rather than
 * assuming the full five. There is no refresh operation: a long-running client
 * mints a fresh token from its own backend rather than holding or renewing one.
 *
 * Whom the token names decides what your own organization's content is served
 * as. A token naming a member of the key's organization is served its
 * drafts. A token minted without `user_id`, whatever surface it was minted for,
 * is served exactly what a bare publishable key is on the Map Studio API:
 * `itinerary` and `exportItinerary` serve your organization's itinerary as it
 * was last published, never its draft, and `search` lists only its public
 * itineraries and zones, as last published, and its public collections. A token
 * naming a user whose invitation is still pending, or a member removed since
 * the token was minted, is served exactly what a token minted without `user_id`
 * is. Membership is checked again on every request, so a removal takes effect
 * on the next one. A backend that must read drafts mints its token for a
 * member. The token Mountaya's MCP server holds for its own requests is the one
 * exception, and reads drafts when minted without `user_id`.
 *
 * A request refused before any field runs is answered with the HTTP status its
 * code names:
 * - 401 UNAUTHORIZED: no publishable key, or a secret key sent in its place; an
 *   unknown or revoked key, including any key of a canceled organization; a
 *   session token that is malformed, expired or minted for another publishable
 *   key; no session token at all.
 * - 402 PAYMENT_REQUIRED: the organization does not hold the Data API, or it is
 *   billed by card and has no payment method on file. The Data API is held while
 *   the metered subscription the organization's first card opens is in force, or
 *   by the organization's agreement with Mountaya.
 * - 403 FORBIDDEN: the request's Origin, or failing that its Referer, is
 *   neither one of Mountaya's own pages nor among the organization's allowed
 *   domains, an empty list allowing none (a request carrying neither header, as a
 *   server sends, is not checked); the key lacks the scope the field needs.
 * - 429 TOO_MANY_REQUESTS: the organization's per-minute limit for this API is
 *   spent, or its monthly allowance is, or, on a surface that is never counted,
 *   the bound that surface is held to; or the key was not resolved moments
 *   earlier and the client's IP address has had too many unknown publishable
 *   keys refused within the minute, 60, a key refused again within seconds
 *   counted once. A key resolved moments earlier is never refused that way, and
 *   that 429, answered before any limit is weighed, carries no rate-limit
 *   fields, nor does the 429 of a request from Mountaya's web application whose
 *   session cannot be checked yet, described below. Every 429 carries
 *   `Retry-After`, the whole seconds until the limit lifts, rounded up so it is
 *   at least 1: the seconds left in the minute for the per-minute limit, and the
 *   seconds until the organization's next billing period begins for a spent
 *   allowance, until which every request of the organization's own clients is
 *   refused. Every key of the organization draws on the same per-minute limit,
 *   60 a minute unless the organization's agreement sets another figure, and it
 *   counts HTTP requests: one request is one unit however many root fields it
 *   asks, and a request carries at most four. The organization is also held to a
 *   monthly allowance, 300,000 unless its agreement sets another figure or
 *   leaves it unlimited, which counts something else: root fields answered
 *   without an error over the organization's current billing period, the MCP
 *   server's requests included, so an operation asking two root
 *   fields counts two once both are answered, and a field refused counts
 *   nothing. The allowance is checked before the per-minute limit, so a request
 *   it refuses is not counted against that limit; the per-minute limit counts a
 *   request when it arrives, so a request it refuses counts in its window. Only
 *   the organization's own clients count toward either: a request made with a
 *   session token minted for `api` is recorded as `api` usage, and one made
 *   through Mountaya's MCP server as `mcp`. A request made with a session token
 *   minted for `studio-embedded`, an Embedded Studio's, is recorded as
 *   `studio-embedded` usage, and one from Mountaya's web application, made by a
 *   person signed in to it rather than with a key, as `studio-online` usage of
 *   the organization the person has open; neither is counted toward either,
 *   nor toward an invoice, and each is held to bounds of its own instead,
 *   described under "Mountaya's own surfaces" below. Neither is the routing a
 *   Map Studio write does, a routed segment, an import or a sourced zone, which
 *   is recorded as `studio-embedded` usage under a key and as `studio-online`
 *   usage from Mountaya's web application. A session token minted for
 *   `studio-embedded` is an Embedded Studio's only while the organization holds
 *   Embedded Studio: while it does not, a request made with one is
 *   recorded as `api` usage and counted.
 * A failure while checking a credential, as opposed to a verdict on it, is an
 * opaque 500 INTERNAL_ERROR, never a 401, and so is a failure to read the
 * organization's entitlements, never a 402. A request from Mountaya's web
 * application whose session cannot be checked yet, because too many sessions
 * sent from its address were refused within the minute, is a 429
 * TOO_MANY_REQUESTS with Retry-After, never a 401; no request made with a key
 * is answered it, and it carries no rate-limit fields. Every 401 carries the same message and a WWW-Authenticate
 * header.
 *
 * Rate-limit fields: every answer the limits weighed under a key carries the IETF
 * RateLimit-Policy and RateLimit headers: a 200, a 429, and a refusal made after
 * the limits, steps 10 to 13 of the order below. A refusal made before them,
 * for the method, the credential, the calling page, the session token, the
 * product (402), the key's scope (403) or a missing payment method (402), steps
 * 1 to 8, carries neither, since no limit was weighed for it. RateLimit-Policy
 * names each limit the request was counted against, each with its quota q and
 * window w in seconds: for the organization's own clients, "minute" for the
 * per-minute limit, counted in requests, and "month" for the monthly allowance
 * unless the agreement leaves it unlimited, counted in root fields answered
 * without an error; for a session token minted for studio-embedded, "member" for the bound
 * of the member it names, or "address" for a token minted without `user_id`, and
 * "studio-embedded" for the bound of the organization's Embedded Studios. The
 * Tile API sends the same fields with names of its own beside these, "share"
 * among them, the bound every share link of one organization shares; a client
 * reads a name it does not know as it reads these.
 * RateLimit gives, in the same order, what is left r and the seconds until the
 * window resets t. A figure that cannot be read at that moment leaves its entry
 * out.
 *
 * Time budget: every operation is answered within 30 seconds. One still running
 * then is answered 504 GATEWAY_TIMEOUT, whatever was in flight, with no data. A
 * client that waits a little longer than that before it gives up, as Mountaya's
 * SDKs do, never gives up on an answer that was coming. The request counts toward
 * the per-minute limit as any other, and its root fields toward no allowance.
 *
 * Mountaya's own surfaces: a request made with a session token minted for
 * studio-embedded, which every Embedded Studio runs on, the editor and its
 * read-only viewer alike, is held to 300 requests a minute per member the token
 * names, or per client IP address for a token minted without `user_id`, an IPv6
 * address counted by its /64 prefix, and then to 3,000 a minute per organization
 * across every such token of its keys; the first bound refuses before the second
 * counts. A request from Mountaya's web application is held to 300 a minute per
 * person signed in to it, a bound that carries no rate-limit fields, a 429 of it
 * included. Past a bound, the request is a 429 with Retry-After.
 * Such a request is otherwise answered as any other: it needs the DATA scope and
 * the Data API product, and the surface its session token was minted for
 * decides only how it is recorded and bounded.
 *
 * Request identifier: every answer carries X-Request-Id, the identifier of the
 * request, 32 lowercase hexadecimal characters chosen by Mountaya, a 200 and a
 * refusal alike. Quote it when reporting a problem.
 *
 * Browsers: this API answers a CORS preflight, and advertises POST and OPTIONS,
 * the only methods it takes.
 *
 * The scope the key must carry is declared per field by the @pkeyScope directive,
 * and every field accepts either of two. A request sent straight to this API needs
 * the DATA scope. A request made through Mountaya's MCP server needs MCP instead.
 * Which of the two applies is decided by how the request arrives, and a caller
 * cannot choose it. Holding one scope never grants the other. DATA and MCP are how
 * this schema spells a key's `data` and `mcp` scopes, the same idiomatic spelling
 * every shared enum uses here.
 *
 * Errors follow the GraphQL spec error envelope. Each entry carries:
 * - "message": a human-readable string localized by the Accept-Language header. A
 *   region tag falls back to its primary language, so fr-CA reads French, and a
 *   language this API does not carry reads English. A refusal relayed from the
 *   routing engine, which `directions` alone relays, carries the engine's own
 *   message, in English, and so does a refusal by the GraphQL protocol itself,
 *   described below. An upstream's answer is the caller's to fix only where a
 *   field says so; every other failure of the routing engine, the geocoder or the
 *   elevation source is INTERNAL_ERROR.
 * - "extensions.code": an ErrorCode value, whose description says which of them
 *   this API sends.
 * - "extensions.path": on every VALIDATION_FAILED entry, the field path within
 *   the operation's input (e.g. ["input", "waypoints", 0]), or ["input"] alone
 *   when the refusal is about the input as a whole. A field keeps its own name
 *   whatever it is called, so `geocode`'s `query` is ["input", "query"]. It sits UNDER extensions here,
 *   which is where a GraphQL client reads per-error detail. The REST surfaces carry
 *   the same fact on the entry itself, a sibling of "message", and prefix it
 *   ["request", ...] instead. Only the position and the prefix are
 *   surface-idiomatic; the field it names is the same one.
 * - One entry per refused field within a validation stage. An input is checked in
 *   stages, and a later stage runs only once the earlier ones pass: the length of a
 *   list of positions and the fields beside it are checked before each position in
 *   it, so a refused `speed` hides a refused waypoint until it is corrected. Correct
 *   what was reported and send again. A 5xx entry is opaque by construction: a
 *   generic localized message, no "extensions.path", and the spec "path" of the
 *   field that failed.
 *
 * HTTP status: a request refused before any field runs, as listed under
 * Authentication, carries the status its code names, and so do a request sent
 * with any method but POST (405 METHOD_NOT_ALLOWED), a body over 32 MiB (413
 * PAYLOAD_TOO_LARGE), a request asking to upgrade its connection, a body not
 * sent as application/json, or one that does not decode as a JSON object (400
 * BAD_REQUEST, which never echoes the body), and a request past its time budget
 * (504 GATEWAY_TIMEOUT). The 405 is answered before the
 * credential is read, costs no rate-limit unit, and names POST in its Allow
 * header. The 413 and the 400 are answered once the credential, the product, the
 * key's scope and the per-minute limit have passed, and count against that
 * limit. Once fields run, their errors arrive in a 200 response beside
 * whatever data resolved. A field answered only in part because an upstream
 * failed on Mountaya's side keeps the data it resolved and carries an
 * INTERNAL_ERROR entry at its own path, and counts as a failed field.
 *
 * A few requests are refused by the GraphQL protocol itself, before any field
 * runs, with codes outside ErrorCode: GRAPHQL_PARSE_FAILED for a document that
 * does not parse and GRAPHQL_VALIDATION_FAILED for one that does not validate
 * against this schema, both with status 422, or 400 when the response is
 * negotiated as application/graphql-response+json: when the Accept header names
 * that type ahead of application/json, application/* and *\/*, or is present and
 * names none of the four. This API supports automatic persisted queries: a
 * request carrying only the hash of a document the API does not hold is answered
 * PERSISTED_QUERY_NOT_FOUND with status 200, and is sent again with the document.
 * A persisted-query request the API refuses for another reason, a
 * `persistedQuery` extension it cannot read, one naming a protocol version other
 * than 1, or a hash that does not match the document sent beside it, is answered
 * BAD_REQUEST with status 200 and a message in English; sending it again
 * unchanged gets the same answer. Mountaya's SDKs also recognize
 * PERSISTED_QUERY_NOT_SUPPORTED, the answer of a server that declines the
 * protocol, which this API never sends.
 *
 * Every operation is held to a depth limit of 15 and then to a complexity ceiling
 * of 500 before any field runs. A root field is at depth one and each selection
 * nested inside a field one deeper, through fragments as written in place, and
 * the introspection fields are not counted. An operation whose selections nest
 * deeper than 15 levels is refused as a whole: `data` is null and the one error
 * carries the code DEPTH_LIMIT_EXCEEDED, outside ErrorCode, with a message in
 * English, in a 200 response. No query of this schema needs that depth with its
 * full selection. A field costs one plus what its selection costs, and a root
 * field costs 100 on top, so an operation carries at most four root fields,
 * aliases included, however small their selections, while any single query of
 * this schema fits with its full selection. An operation over the ceiling is
 * refused as a whole the same way, its one error carrying the code
 * COMPLEXITY_LIMIT_EXCEEDED, outside ErrorCode. Split a larger batch across
 * requests.
 *
 * An enum value sent in the variables must be spelled as this schema spells it.
 * One spelled in another case, such as city for CITY or en for EN, passes the
 * protocol's validation, which ignores case, and is then refused as a whole:
 * `data` is null and the one error carries the code GRAPHQL_VALIDATION_FAILED,
 * with the value's place under its variable as its `path`, such as
 * ["variable", "input", "layers", 0], in a 200 response. An enum value written
 * in the document itself is matched exactly by the protocol's validation, and
 * refused there as any other document that does not validate is.
 *
 * Which refusal you get first: a request that is wrong in more than one way is
 * answered for the first check it fails, and for that one alone. Fix what the
 * answer names and send the request again: the next answer names the next
 * problem, if there is one. The checks run in this order.
 * 1. 405 METHOD_NOT_ALLOWED: any method but POST, before the credential is read.
 *    Send a POST.
 * 2. 429 TOO_MANY_REQUESTS, with Retry-After, for a key not resolved moments
 *    earlier when the client's IP address has had too many unknown publishable
 *    keys refused within the minute; then 401 UNAUTHORIZED: no publishable key,
 *    a secret key sent in its place, or a key that is unknown or revoked. Send
 *    the organization's publishable key.
 * 3. 401 UNAUTHORIZED: the key's organization has been canceled. Nothing about
 *    the request clears it.
 * 4. 403 FORBIDDEN: the request's Origin, or failing that its Referer, names a
 *    page the organization does not allow. Add the page's host to the
 *    organization's allowed domains, or call from your backend, which sends
 *    neither header.
 * 5. 401 UNAUTHORIZED: the session token is malformed, expired or minted for
 *    another publishable key, or there is none. Mint a fresh one with
 *    postSession.
 * 6. 402 PAYMENT_REQUIRED: the organization does not hold the Data API. It
 *    clears when the organization's first card opens the metered subscription,
 *    or when its agreement grants the product.
 * 7. 403 FORBIDDEN: the key does not carry the scope the field needs, DATA, or
 *    MCP on a request through Mountaya's MCP server. Give the key that scope.
 * 8. 402 PAYMENT_REQUIRED: the organization is billed by card and has no payment
 *    method on file. Save one.
 * 9. 429 TOO_MANY_REQUESTS, each with Retry-After: for the organization's own
 *    clients, first a spent monthly allowance, then the per-minute limit; for a
 *    session token minted for studio-embedded, the bound of its member, or of
 *    its client IP address for a token minted without `user_id`, then its
 *    organization's. Wait as long as it says.
 * 10. 413 PAYLOAD_TOO_LARGE: a body over 32 MiB. Send a smaller one.
 * 11. 400 BAD_REQUEST: a request asking to upgrade its connection, a body not
 *     sent as application/json, or one that does not decode as a JSON object: a
 *     member named twice and text that is not valid UTF-8, a lone surrogate
 *     escape included, among it. Send the operation as one JSON object.
 * 12. The GraphQL protocol, as described above: the persisted query
 *     (PERSISTED_QUERY_NOT_FOUND, or BAD_REQUEST in a 200 response), then the
 *     document (GRAPHQL_PARSE_FAILED, GRAPHQL_VALIDATION_FAILED), then the
 *     depth limit (DEPTH_LIMIT_EXCEEDED), then the complexity ceiling
 *     (COMPLEXITY_LIMIT_EXCEEDED), then an enum value in the
 *     variables spelled in another case (GRAPHQL_VALIDATION_FAILED, in a 200
 *     response).
 * 13. The fields: VALIDATION_FAILED, NOT_FOUND and the rest, each entry in a 200
 *     response beside whatever data resolved.
 * A request through Mountaya's MCP server meets the same checks, with MCP in
 * place of DATA at step 7. That server calls this API from its own backend with
 * a session it obtains itself, so step 4 never refuses it. Two exceptions. An
 * assistant connected over OAuth is refused a key without MCP when it connects,
 * with a 403, whether or not the organization holds the Data API, since
 * connecting asks for no product; its tool calls then meet step 6 as every
 * request does. A client sending its own publishable and secret keys, when the
 * two belong to two organizations, is refused with a 403 FORBIDDEN when that
 * server obtains its session, before any of these checks. Send two keys of the
 * same organization.
 */
export type QueryTerrainSamplesArgs = {
  input: TerrainSamplesInput;
};

/**
 * Unit family a range value is measured in. Shared vocabulary with the Map Studio
 * API, which carries the same two members as `RangeType` for a sourced zone's
 * range values, because a sourced zone is the polygon an isochrone computed. Each
 * surface spells it idiomatically: `TIME` here, `time` there.
 */
export type RangeType =
  /** A budget of travel distance, in meters. */
  | "DISTANCE"
  /** A budget of travel time, in seconds. */
  | "TIME";

/** Input for a reverse geocoding query. */
export type ReverseGeocodeInput = {
  /**
   * Boolean-per-category filter applied to the geocoded place output. When
   * omitted, every category is allowed. It runs on the places the geocoder
   * returned for `limit`, so it can leave fewer than `limit`.
   */
  categories?: InputMaybe<PlaceCategoriesInput> | undefined;
  /**
   * Language of the returned names. Only EN and FR are localized; any other
   * language reads English. Defaults to English when omitted.
   */
  language?: InputMaybe<Language> | undefined;
  /**
   * Layers to restrict results to, at most 10. When omitted, all layers are
   * eligible. Like `categories`, it runs on the places the geocoder returned for
   * `limit`, so it can leave fewer than `limit`, or none, even where more places
   * of those layers exist: POSTCODE does not narrow the geocoder's own search,
   * and POI and NATURAL narrow it only to the one set both belong to. Raise
   * `limit` when a narrow filter leaves too few.
   */
  layers?: InputMaybe<Array<GeocodeLayer>> | undefined;
  /**
   * Maximum number of places to return. Must be between 1 and 50; defaults to 1,
   * since a reverse lookup asks which single place a coordinate falls in.
   */
  limit?: InputMaybe<Scalars["Int"]["input"]> | undefined;
  /**
   * [longitude, latitude] anchor point to reverse-geocode: exactly two numbers, in
   * range (VALIDATION_FAILED at ["input", "point"] otherwise).
   * Example: [6.8712, 45.9231] for Chamonix.
   */
  point: Array<Scalars["Float"]["input"]>;
  /**
   * Maximum search radius in meters around the anchor point.
   * Must be between 1 and 5000.
   */
  radiusMeters?: InputMaybe<Scalars["Int"]["input"]> | undefined;
};

/** Result of a reverse geocoding query. */
export type ReverseGeocodeResult = {
  /** Number of places returned: the length of `places`, at most `limit`. */
  count: Scalars["Int"]["output"];
  /** List of named places, in the order the geocoder returns them for the point. */
  places: Array<Place>;
  /** Echo of the anchor [longitude, latitude] point used for the lookup. */
  point: Array<Scalars["Float"]["output"]>;
};

/** A coordinate index range with the access restrictions that apply to it. */
export type RoadAccessRestrictionInfo = {
  /** Start index in the coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** End index in the coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /**
   * Every access restriction tagged on this coordinate range, for the activity's
   * mode of travel. A way can carry several at once. Never empty: a range with no
   * restriction is not reported at all.
   */
  values: Array<RoadAccessRestrictionType>;
};

/**
 * An access restriction tagged on a way in OpenStreetMap (the `access` key and
 * its mode-specific variants such as `foot`), resolved for the activity's mode of
 * travel.
 *
 * A stretch carries a LIST of these rather than a single value: a way can be
 * tagged with several restrictions at once, and every one found is reported. An
 * unrestricted stretch, the common case, is not reported at all.
 *
 * PERMISSIVE, AGRICULTURAL and FORESTRY are told apart from a genuine restriction
 * only where the routing engine returns per-stretch access data. Where it returns
 * none, the route-level warning that stands in for that data is raised by any
 * access tag, those three included (see RouteAdvisories).
 */
export type RoadAccessRestrictionType =
  /** Access is limited to agricultural traffic (`access=agricultural`). Reported so a route over a farm track is never a surprise, but NOT treated as a hazard: farm tracks are ordinary terrain on foot. */
  | "AGRICULTURAL"
  /** Access is limited to customers of the adjoining premises (`access=customers`). */
  | "CUSTOMERS"
  /** Access is limited to deliveries (`access=delivery`). */
  | "DELIVERY"
  /** Access is limited to reaching a destination on the way itself, not passing through (`access=destination`). */
  | "DESTINATION"
  /** Access is limited to forestry traffic (`access=forestry`). Reported but, like AGRICULTURAL, not treated as a hazard. */
  | "FORESTRY"
  /** Access is forbidden (`access=no`). */
  | "NO"
  /** The owner tolerates passage and may withdraw it at any time (`access=permissive`). This grants access rather than restricting it, so it is reported but is not treated as a hazard. */
  | "PERMISSIVE"
  /** Access requires an individual permit (`access=permit`). */
  | "PERMIT"
  /** Access is limited to the owner and their guests (`access=private`). */
  | "PRIVATE"
  /** Access is restricted without the tagging saying to whom (`access=restricted`). Treated as a genuine restriction. */
  | "RESTRICTED"
  /** Access is limited to vehicles servicing the way or the premises on it (`access=service`). */
  | "SERVICE"
  /** The way carries an access restriction whose nature is not recorded (`access=unknown`). Treated as a genuine restriction, because an unrecorded restriction is not an absent one. */
  | "UNKNOWN";

/**
 * Route-level hazards a client should surface before committing a computed route.
 *
 * Each flag is decided by the matching info list when the routing engine returns
 * per-stretch data for the route, and by the warning the engine attaches to the
 * route when it does not. A flag can therefore be true while its info list is
 * empty. On `directions` and `suggestions`, a SKI_TOURING, CROSS_COUNTRY_SKIING or
 * SNOWSHOE_WALKING route never carries per-stretch data, so its flags always come
 * from the warning.
 */
export type RouteAdvisories = {
  /**
   * True when the route crosses at least one way carrying a genuine access
   * restriction. PERMISSIVE grants access rather than restricting it, and
   * AGRICULTURAL and FORESTRY are ordinary terrain on foot, so none of the three
   * raises this flag where the routing engine returns per-stretch access data.
   * Where it returns none, the flag follows the engine's route-level warning,
   * which any access tag raises, those three included.
   */
  restrictedAccess: Scalars["Boolean"]["output"];
  /**
   * The stretches that carry an access tag, referencing coordinate indices, and
   * only those. PERMISSIVE, AGRICULTURAL and FORESTRY stretches are listed too, as
   * information. Empty when there are none, or when the engine returned no
   * per-stretch access data (read `restrictedAccess` then).
   */
  roadAccessInfo: Array<RoadAccessRestrictionInfo>;
  /**
   * True when the route crosses at least one way that charges a toll for the
   * activity's mode of travel.
   */
  tollway: Scalars["Boolean"]["output"];
  /**
   * The stretches that cross a tollway, referencing coordinate indices, and only
   * those. Empty when there are none, or when the engine returned no per-stretch
   * toll data (read `tollway` then).
   */
  tollwayInfo: Array<TollwayInfo>;
};

/** A route-level hazard a directions request can ask to route around. */
export type RouteHazard =
  /** A way carrying a genuine access restriction. PERMISSIVE, AGRICULTURAL and FORESTRY ways do not count: the owner tolerates passage on the first, and the other two are ordinary terrain on foot. */
  | "RESTRICTED_ACCESS"
  /** A way that charges a toll for the activity's mode of travel. */
  | "TOLLWAY";

/** Input for the unified search query. */
export type SearchInput = {
  /**
   * Activity slug used to filter the ways target: a way the activity cannot use is
   * left out, and the order of the rest is unchanged. Ignored unless
   * targets.ways = true.
   */
  activity?: InputMaybe<ActivitySlug> | undefined;
  /**
   * [minLongitude, minLatitude, maxLongitude, maxLatitude] bounding box used to
   * restrict the search area for the places, pois, and ways targets. [0, 0, 0, 0]
   * and an empty list both mean no box; any count other than four fails the
   * request with VALIDATION_FAILED at ["input", "bbox"]. Each of those three
   * targets also requires values in range, each minimum strictly below its maximum
   * and each axis spanning at most 90 degrees, and reports a box that breaks those
   * rules in `errors`.
   */
  bbox?: InputMaybe<Array<Scalars["Float"]["input"]>> | undefined;
  /**
   * Optional boolean-per-category filter applied to the places target. When
   * omitted, every category is allowed. Ignored unless targets.places = true.
   */
  categories?: InputMaybe<PlaceCategoriesInput> | undefined;
  /**
   * [longitude, latitude] center used to bias ranking toward nearby results for
   * the places, pois, and ways targets: exactly two numbers, in range, or the
   * request fails with VALIDATION_FAILED at ["input", "focus"]. [0, 0] and an empty
   * list both mean no focus.
   */
  focus?: InputMaybe<Array<Scalars["Float"]["input"]>> | undefined;
  /**
   * Language of the names the places, pois and ways targets return. Only EN and FR
   * are localized; any other language reads English. The itineraries, collections
   * and zones targets ignore it and return names as they were written. Defaults to
   * English when omitted.
   */
  language?: InputMaybe<Language> | undefined;
  /**
   * Per-target maximum number of results. Must be between 1 and 50; defaults to 8.
   * The cap applies to each enabled target independently, so the whole result can
   * hold up to `limit` × the number of enabled targets, which is why the default is
   * small. Omitting it caps each target at the default rather than returning
   * everything. A value outside
   * the range is refused by every enabled target, each in its own `errors` entry.
   */
  limit?: InputMaybe<Scalars["Int"]["input"]> | undefined;
  /**
   * Optional POI categories filter applied to the pois target. When omitted,
   * every category is searched. Ignored unless targets.pois = true.
   */
  pois?: InputMaybe<Array<PoiCategory>> | undefined;
  /**
   * User-typed search text, at most 200 characters after trimming. Every target
   * except pois also needs at least one character once trimmed; the pois target
   * accepts an empty query and lists POIs of the requested categories.
   */
  query: Scalars["String"]["input"];
  /**
   * Per-target enable flags. Every field defaults to false; at least one must be
   * true for the query to execute work. When no flag is true, an empty result is
   * returned and no usage is recorded, so the request counts toward neither the
   * monthly allowance nor an invoice, though it still counts toward the
   * per-minute rate limit.
   */
  targets: SearchTargetsInput;
  /**
   * Opt-in to routing-graph verification for the ways target. When true, each
   * candidate way is cross-checked against the same geometry analysis
   * `analyzeGeometry` performs, and an activity for which that analysis finds a
   * stretch it cannot classify is dropped from the way's `activityCompatible`. An
   * activity that could not be checked is kept: a way with no polyline, an
   * analysis that failed, or an activity with no surface analysis, such as the
   * winter ones. Materially increases latency; ignored unless targets.ways = true.
   */
  verifyWays?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
};

/**
 * Result of the unified search query. Each target's section is non-null only
 * when that target was enabled and its branch succeeded; failed branches leave
 * their section null and surface an entry in errors[].
 *
 * That includes `query` and `limit`, which each target checks against its own
 * rules, so a value one target refuses surfaces as its VALIDATION_FAILED entry
 * instead of failing the request. A request whose every enabled target failed is
 * answered no result and one error rather than a result holding nothing but its
 * `errors`: where every target refused the request, the refusal of the first
 * target in the order the sections are listed (VALIDATION_FAILED at the field it
 * names, or its own code), and INTERNAL_ERROR as soon as a target failed on
 * Mountaya's side. Such a request counts toward neither the monthly allowance nor
 * an invoice. A feature two targets found is returned in one
 * section only, as `search` states, so a section can hold fewer entries than its
 * target alone would return.
 *
 * The one exception to a failed branch leaving its section null is the ways
 * target asked to verify (`verifyWays`) whose verification failed on Mountaya's
 * side for some way: it keeps its section, each activity it could not check kept
 * as `verifyWays` keeps an unchecked one, and surfaces an INTERNAL_ERROR entry in
 * errors[] beside it. A request one of whose targets failed on Mountaya's side,
 * or answered only in part because of a failure on Mountaya's side, keeps every
 * section that answered and is recorded as a failure (5xx), so it counts toward
 * neither the monthly allowance nor an invoice.
 */
export type SearchResult = {
  /**
   * Collections section. Null when the collections target was disabled or its
   * branch errored.
   */
  collections?: Maybe<CollectionsResult> | undefined;
  /**
   * Graceful-degradation entries: one per target whose branch failed, or answered
   * only in part because of a failure on Mountaya's side. Empty when every enabled
   * branch succeeded.
   */
  errors: Array<SearchTargetError>;
  /**
   * Itineraries section. Null when the itineraries target was disabled or its
   * branch errored.
   */
  itineraries?: Maybe<ItinerariesResult> | undefined;
  /**
   * Language the place, POI and way names were returned in: the requested language
   * when it is EN or FR, and EN otherwise, including when none was given.
   */
  language: Language;
  /**
   * Geocoded places section. Null when the places target was disabled or its
   * branch errored.
   */
  places?: Maybe<GeocodeResult> | undefined;
  /**
   * Points-of-interest section. Null when the pois target was disabled or its
   * branch errored.
   */
  pois?: Maybe<PoisResult> | undefined;
  /** Echo of the input query. */
  query: Scalars["String"]["output"];
  /** Echo of the per-target enable flags carried by the input. */
  targets: SearchTargets;
  /**
   * Named-ways section. Null when the ways target was disabled or its branch
   * errored.
   */
  ways?: Maybe<WaysResult> | undefined;
  /**
   * Zones section. Null when the zones target was disabled or its branch
   * errored.
   */
  zones?: Maybe<ZonesResult> | undefined;
};

/**
 * Search target entity. Identifies which kind of entity a unified search query
 * should match against.
 */
export type SearchTarget =
  /** Collections of your key's organization. */
  | "COLLECTIONS"
  /** Itineraries of your key's organization. */
  | "ITINERARIES"
  /** Named places from the geocoder (cities, regions, natural features). */
  | "PLACES"
  /** Points of interest such as huts, peaks, parking, and amenities. */
  | "POIS"
  /** Named ways such as trails, paths, and roads. */
  | "WAYS"
  /** Zones of your key's organization. */
  | "ZONES";

/**
 * Single graceful-degradation entry. Emitted in SearchResult.errors when a
 * per-target branch fails.
 */
export type SearchTargetError = {
  /**
   * Why this target's branch failed. The same `extensions.code` that querying this
   * target on its own would have emitted on the spec `errors[]` array.
   */
  code: ErrorCode;
  /** Message describing the failure, localized by the Accept-Language header. */
  message: Scalars["String"]["output"];
  /** Identifier of the target whose branch failed. */
  target: SearchTarget;
};

/**
 * Echo of the per-target enable flags. Mirrors SearchTargetsInput on the
 * output side so clients can drive UI from the result without re-reading the
 * request.
 */
export type SearchTargets = {
  /** Whether the collections target was enabled. */
  collections: Scalars["Boolean"]["output"];
  /** Whether the itineraries target was enabled. */
  itineraries: Scalars["Boolean"]["output"];
  /** Whether the places target was enabled. */
  places: Scalars["Boolean"]["output"];
  /** Whether the pois target was enabled. */
  pois: Scalars["Boolean"]["output"];
  /** Whether the ways target was enabled. */
  ways: Scalars["Boolean"]["output"];
  /** Whether the zones target was enabled. */
  zones: Scalars["Boolean"]["output"];
};

/** Per-target enable flags for the unified search query. */
export type SearchTargetsInput = {
  /** Enable the collections target. */
  collections?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Enable the itineraries target. */
  itineraries?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Enable the geocoded places target. */
  places?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Enable the points-of-interest target. */
  pois?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Enable the named-ways target. */
  ways?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
  /** Enable the zones target. */
  zones?: InputMaybe<Scalars["Boolean"]["input"]> | undefined;
};

/** A coordinate index range with an associated slope angle in degrees. */
export type SlopeInfo = {
  /** Start index in the coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** End index in the coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /** Slope angle in degrees. Positive values indicate uphill, negative values indicate downhill. */
  value: Scalars["Float"]["output"];
};

/**
 * A coordinate index range with an associated travel speed in km/h.
 *
 * This is the RESOLVED speed the travel-time model computed for that stretch from
 * the flat pace and the ground it crosses, not the flat pace itself.
 */
export type SpeedInfo = {
  /** Start index in the coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** End index in the coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /**
   * Travel speed in km/h over this stretch. Always positive. Slower than the flat
   * pace on a climb, faster on a descent, and reduced further by a coarse surface
   * or a technical trail. Never above the activity's maximum speed, in km/h: 12 for
   * HIKING_AND_TRAIL, 20 for PROFESSIONAL_TRAIL, 22 for RUNNING, 60 for
   * ROAD_CYCLING, 40 for BACKCOUNTRY_SKIING and SKI_TOURING, 30 for
   * CROSS_COUNTRY_SKIING and 8 for SNOWSHOE_WALKING. A stretch at that cap stays
   * there whatever `speed` asks for.
   */
  value: Scalars["Float"]["output"];
};

/**
 * Slope steepness band, matching the steepness overlay's legend. Covers 25 to 45+
 * degrees, the angle range where slopes become most hazardous.
 */
export type SteepnessBand =
  /** Above 45 degrees. Terrain rarely holds a deep snowpack at this angle but often presents other hazards such as cliffs. */
  | "ABOVE_45"
  /** 25 to 30 degrees. */
  | "FROM_25_TO_30"
  /** 30 to 35 degrees. */
  | "FROM_30_TO_35"
  /** 35 to 40 degrees. */
  | "FROM_35_TO_40"
  /** 40 to 45 degrees. */
  | "FROM_40_TO_45";

/**
 * A single suggested route candidate with distance, duration, elevation,
 * geometry, and analysis.
 */
export type SuggestionRoute = {
  /**
   * Surface and way type analysis for the route geometry. Its `advisories` raise
   * no flag, because a candidate that crosses a tollway or an access-restricted
   * way is never returned.
   */
  analysis: GeometryAnalysis;
  /**
   * Total route distance in meters, measured as the planimetric great-circle
   * length of the geometry field, with elevation ignored. This is measured from
   * the candidate, so it may differ from the requested target distance.
   */
  distance: Scalars["Float"]["output"];
  /**
   * Estimated route duration in seconds, computed over the terrain the candidate
   * crosses rather than over its distance, anchored on the requested `speed` (or
   * the activity default) as the pace on level ground. Integrating
   * `analysis.speedInfo` over the geometry reproduces this number exactly.
   */
  duration: Scalars["Float"]["output"];
  /**
   * Elevation summary including altitude bounds, total gain/loss, and gradient
   * extremes.
   */
  elevation: ElevationSummary;
  /** GeoJSON geometry representing the route path. */
  geometry: Scalars["GeoJSON"]["output"];
  /**
   * Seed value used to generate this route candidate. Pass this seed back in
   * SuggestionsInput.seeds.include to pin this route into a future result, or
   * in .exclude to filter it out of the fresh candidate pool. Reproducing a
   * route also requires passing the same start/end/distance/points as the
   * original request. Mismatched inputs will produce a different route even
   * with the same seed.
   */
  seed: Scalars["Int"]["output"];
  /** Turn-by-turn direction steps along this candidate, in travel order. */
  steps: Array<DirectionsStep>;
  /**
   * Human-readable route summary.
   * Example: "20.1 km, ~5h30m, +850m / -850m elevation, 45% path, 38% track."
   */
  summary: Scalars["String"]["output"];
};

/**
 * Seed directives controlling which route candidates the server returns.
 * Combined with SuggestionsInput.candidates (the total result size), include
 * pins specific seeds into the result and exclude filters them out of the
 * fresh candidate pool. A seed appearing in both lists is VALIDATION_FAILED at
 * ["input", "seeds"]. The caller is responsible for passing the same
 * start/end/distance/points as the original request when reproducing a seed. The
 * server does not validate this, and mismatched inputs will produce a different
 * route even with the same seed.
 */
export type SuggestionSeedsInput = {
  /**
   * Seeds to exclude from the fresh candidate pool, at most 100 (more is
   * VALIDATION_FAILED at ["input", "seeds", "exclude"]). Any
   * deterministically-generated seed matching a value in this list is skipped,
   * so clients can ask for new variations that differ from ones they have
   * already seen.
   */
  exclude?: InputMaybe<Array<Scalars["Int"]["input"]>> | undefined;
  /**
   * Seeds to pin into the result, in the order provided, each returned as long as
   * it still routes without crossing a hazard. There may be no more of them than
   * `candidates`, and none may repeat; either refusal is VALIDATION_FAILED at
   * ["input", "seeds", "include"]. Any remaining slots are filled with fresh
   * candidates.
   */
  include?: InputMaybe<Array<Scalars["Int"]["input"]>> | undefined;
};

/** Input for generating route suggestions matching distance constraints. */
export type SuggestionsInput = {
  /**
   * Activity to use for routing. BACKCOUNTRY_SKIING, GRAVEL_BIKE and MOUNTAIN_BIKE
   * have no routing and are VALIDATION_FAILED at ["input", "activity"].
   */
  activity: ActivitySlug;
  /**
   * Target elevation gain (ascent) in meters, a finite number, 0 or more (a
   * negative value, NaN or Infinity is VALIDATION_FAILED at ["input", "ascent"]).
   * A positive target ranks fresh
   * candidates by their distance and ascent gaps combined, and drops every fresh
   * candidate whose ascent is more than 50% above or below it, so fewer routes than
   * `candidates`, or none, can come back with no error. Only a candidate that
   * failed on Mountaya's side adds an error to such an answer (see `start` for
   * when it is asked for once more, and SuggestionsResult.routes). A pinned seed
   * is kept whatever its ascent.
   * Example: 800.0 for 800 m of climbing.
   */
  ascent?: InputMaybe<Scalars["Float"]["input"]> | undefined;
  /**
   * Number of route candidates to generate. Must be between 1 and 10. Each
   * candidate uses a different random seed, producing different route shapes.
   * Example: 3 for three route options.
   */
  candidates: Scalars["Int"]["input"];
  /**
   * Target total distance for the route in meters, greater than 0 and at most
   * 100 km, the routing engine's own ceiling for a route and for a loop. For a
   * point-to-point route it must also be at least the straight-line distance
   * from `start` to `end`. Either refusal is VALIDATION_FAILED at
   * ["input", "distance"].
   * Example: 20000 for a 20 km route.
   *
   * A target, not a promise. Candidates are shaped toward it while they are being
   * built, and the distance reported back is measured from each candidate's
   * finished geometry, so a loop in particular may land short of it. Rank on the
   * returned value rather than assuming the target was met.
   */
  distance: Scalars["Float"]["input"];
  /**
   * End point as [longitude, latitude] (WGS 84): exactly two numbers, a longitude
   * between -180 and 180 and a latitude between -90 and 90 (VALIDATION_FAILED at
   * ["input", "end"] otherwise). When omitted, the route loops back to the start
   * point. When provided and different from start, generates a point-to-point
   * route shaped to meet the target distance.
   * Example: [6.7113, 45.8929] (Saint-Gervais-les-Bains).
   */
  end?: InputMaybe<Array<Scalars["Float"]["input"]>> | undefined;
  /**
   * Number of route shaping points (2-10, default 5). Higher values produce
   * rounder, more circular loops. Only applies to loop routes.
   * Example: 5 (default). Higher values (8-10) produce rounder loops.
   */
  points?: InputMaybe<Scalars["Int"]["input"]> | undefined;
  /**
   * Optional directives to pin specific seeds into the result (include) and/or
   * avoid specific seeds when generating fresh candidates (exclude). Useful to
   * reproduce previously-returned routes, discover new variations different
   * from ones already seen, or both in one call. See SuggestionSeedsInput for
   * details.
   */
  seeds?: InputMaybe<SuggestionSeedsInput> | undefined;
  /**
   * Travel speed in km/h on LEVEL ground, a finite number greater than 0 (anything
   * else, NaN and Infinity included, is VALIDATION_FAILED at ["input", "speed"]).
   * When provided, it replaces the
   * selected activity's default as the flat pace the travel-time model starts
   * from.
   *
   * It is not the speed the route is travelled at: the model resolves a speed per
   * stretch from this pace and the ground (slower on a climb, faster on a
   * descent, and slower again over a coarse surface or a technical trail), caps
   * each stretch at the activity's maximum speed (see SpeedInfo), and integrates
   * the duration over that. Read `analysis.speedInfo` for what each stretch
   * resolved to. While no stretch reaches that cap, duration is inversely
   * proportional to this figure, so halving it doubles the duration.
   * Example: 4.5 for hiking, 25.0 for road cycling.
   */
  speed?: InputMaybe<Scalars["Float"]["input"]> | undefined;
  /**
   * Starting point as [longitude, latitude] (WGS 84): exactly two numbers, a
   * longitude between -180 and 180 and a latitude between -90 and 90
   * (VALIDATION_FAILED at ["input", "start"] otherwise).
   * Example: [6.8712, 45.9231] (Chamonix).
   *
   * When no hazard-free candidate can be generated from the given points, the
   * request fails with VALIDATION_FAILED at ["input", "start"] rather than
   * returning one that crosses something, and so does a request for which no
   * candidate can be routed at all because the routing engine finds no routable
   * point or no route for any of them. A candidate that failed on Mountaya's side
   * is asked for once more when the answer would otherwise fall short or fail
   * because of it and the request's time budget leaves room, and one that
   * answers then leaves these answers as they are. When no candidate survives
   * and one of them failed on Mountaya's side, the request is INTERNAL_ERROR
   * instead, whichever candidate finished first.
   */
  start: Array<Scalars["Float"]["input"]>;
};

/** Result of a suggestions query, containing multiple route candidates. */
export type SuggestionsResult = {
  /**
   * Suggested route candidates: pinned seeds first, in the order given, then
   * fresh candidates nearest the target distance first, or nearest the distance
   * and ascent targets combined when `ascent` is positive. Can hold fewer routes
   * than `candidates`.
   *
   * A candidate crossing a hazard is dropped. For SKI_TOURING,
   * CROSS_COUNTRY_SKIING and SNOWSHOE_WALKING the hazard check reads the routing
   * engine's route-level warning, as there is no per-stretch data for those three
   * (see RouteAdvisories). That warning is raised by any access tag, so a
   * candidate crossing a PERMISSIVE, AGRICULTURAL or FORESTRY way is dropped as
   * well.
   *
   * When fewer candidates than `candidates` survive because one failed on
   * Mountaya's side, or a seed `seeds.include` names failed there (whether asked
   * for once more or not, as `start` states), the field keeps the candidates that
   * survived and carries an INTERNAL_ERROR entry in `errors` beside them, and the
   * request is recorded as a failure (5xx), so it counts toward neither the
   * monthly allowance nor an invoice. An answer holding every candidate asked for
   * is served whichever extra candidate failed, and a candidate the routing
   * engine found no routable point or no route for is no such failure.
   */
  routes: Array<SuggestionRoute>;
};

/** A coordinate index range with an associated surface type. */
export type SurfaceInfo = {
  /** Start index in the coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** End index in the coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /** Surface type for this coordinate range. */
  value: SurfaceType;
};

/**
 * Classification of the ground surface a stretch of route is carried on: what it
 * is paved with, rather than the character of the way.
 */
export type SurfaceType =
  /** Asphalt surface. */
  | "ASPHALT"
  /** Cobblestone surface. */
  | "COBBLESTONE"
  /** Compacted gravel surface. */
  | "COMPACTED_GRAVEL"
  /** Concrete surface. */
  | "CONCRETE"
  /** Dirt surface. */
  | "DIRT"
  /** Fine gravel surface. */
  | "FINE_GRAVEL"
  /** Grass surface. */
  | "GRASS"
  /** Grass paver surface. */
  | "GRASS_PAVER"
  /** Gravel surface. */
  | "GRAVEL"
  /** Natural ground surface. */
  | "GROUND"
  /** Ice surface. */
  | "ICE"
  /** Metal surface. */
  | "METAL"
  /** Generic paved surface. */
  | "PAVED"
  /** Paving stones surface. */
  | "PAVING_STONES"
  /** Sand surface. */
  | "SAND"
  /** Unknown or unclassified surface. */
  | "UNKNOWN"
  /** Generic unpaved surface. */
  | "UNPAVED"
  /** Wooden surface. */
  | "WOOD"
  /** Woodchips surface. */
  | "WOODCHIPS";

/** Input for a gridded terrain query over an area. */
export type TerrainGridInput = {
  /**
   * [minLongitude, minLatitude, maxLongitude, maxLatitude] bounding box to sample:
   * exactly four values, each minimum strictly below its maximum, both corners
   * valid coordinates, and an area of at most 100 km². A box that breaks any of
   * these is VALIDATION_FAILED at or below ["input", "bbox"]. The grid's cells
   * also fall in at most 256 distinct elevation tiles at zoom 14, counted from
   * the laid-out cells before any is fetched, and more is VALIDATION_FAILED at
   * ["input", "bbox"]. A tile's ground shrinks toward the poles, so a full 64 by
   * 64 grid over 100 km² fits up to about 70 degrees of latitude, and nearer the
   * poles needs a smaller box or fewer cells.
   * Example: [6.81, 45.90, 6.87, 45.94] (the Aiguille du Midi cirque).
   */
  bbox: Array<Scalars["Float"]["input"]>;
  /**
   * Number of grid columns. Must be between 2 and 64 (VALIDATION_FAILED at
   * ["input", "cols"] otherwise).
   */
  cols?: InputMaybe<Scalars["Int"]["input"]> | undefined;
  /**
   * Number of grid rows. Must be between 2 and 64 (VALIDATION_FAILED at
   * ["input", "rows"] otherwise).
   */
  rows?: InputMaybe<Scalars["Int"]["input"]> | undefined;
};

/** Result of a gridded terrain query over an area. */
export type TerrainGridResult = {
  /**
   * Grid cells in row-major order: the cell at (col, row) is at index row * cols + col.
   * Row 0 runs along the northern edge of the box and column 0 along its western
   * edge, and each cell is read at its centre rather than at a corner.
   */
  cells: Array<TerrainSample>;
  /** Number of grid columns. */
  cols: Scalars["Int"]["output"];
  /** Total number of cells returned (cols * rows). */
  count: Scalars["Int"]["output"];
  /**
   * Number of cells that fall inside DEM coverage. Weight any average by this
   * rather than by count.
   */
  coveredCount: Scalars["Int"]["output"];
  /**
   * Ground resolution of one DEM pixel in meters, measured at the first sample's
   * latitude. It varies with latitude, so over a result spanning a wide range of
   * latitudes it describes the first sample's ground rather than every sample's.
   */
  resolutionMeters: Scalars["Float"]["output"];
  /** Number of grid rows. */
  rows: Scalars["Int"]["output"];
  /**
   * Zoom level of the sampled DEM tiles, so a result can be reproduced exactly.
   * A standard Web Mercator XYZ zoom, chosen by the server rather than the
   * caller: every request samples at the same zoom, the deepest the elevation
   * source serves, so two answers about the same ground are always comparable.
   * Treat it as reported, not requested.
   */
  zoom: Scalars["Int"]["output"];
};

/** Input for a terrain profile along a geometry. */
export type TerrainProfileInput = {
  /**
   * Ordered list of [longitude, latitude] coordinate pairs forming the geometry (WGS 84).
   * Between 2 and 10,000 positions; any other count is VALIDATION_FAILED at
   * ["input", "coordinates"]. Each is exactly two numbers, a longitude between -180
   * and 180 and a latitude between -90 and 90, and one that is not is
   * VALIDATION_FAILED at ["input", "coordinates", i]. The line, measured along its
   * positions, is at most 500 km long, and its samples fall in at most 256
   * distinct elevation tiles at zoom 14, counted from the laid-out samples before
   * any is fetched; a line past either is VALIDATION_FAILED at
   * ["input", "coordinates"], before any elevation is read.
   * Example: [[6.8667, 45.9195], [6.8712, 45.9231], [6.8790, 45.9160]] (a short trail segment).
   */
  coordinates: Array<Array<Scalars["Float"]["input"]>>;
  /**
   * Target sampling interval along the geometry in meters. Must be between 10 and
   * 1000 (VALIDATION_FAILED at ["input", "spacingMeters"] otherwise).
   *
   * It is a target, not a guarantee, in both directions. Every input vertex is
   * retained, so the interval across a bend is SHORTER; and a line long enough to
   * need more than 2,000 samples between its vertices is sampled at a coarser
   * interval, so one profile holds at most 12,000 samples. Read each sample's own
   * distanceMeters rather than assuming the interval.
   */
  spacingMeters?: InputMaybe<Scalars["Float"]["input"]> | undefined;
};

/** Result of a terrain profile along a geometry. */
export type TerrainProfileResult = {
  /** Total number of samples returned, ordered along the geometry. */
  count: Scalars["Int"]["output"];
  /**
   * Number of samples that fall inside DEM coverage. Weight any average by this
   * rather than by count.
   */
  coveredCount: Scalars["Int"]["output"];
  /**
   * Ground resolution of one DEM pixel in meters, measured at the first sample's
   * latitude. It varies with latitude, so over a result spanning a wide range of
   * latitudes it describes the first sample's ground rather than every sample's.
   */
  resolutionMeters: Scalars["Float"]["output"];
  /**
   * Surface readings ordered along the geometry. Read each sample's own
   * distanceMeters rather than deriving it from the index: the interval is a target
   * that shortens across a retained input vertex and widens on a very long line.
   */
  samples: Array<TerrainSample>;
  /**
   * Zoom level of the sampled DEM tiles, so a result can be reproduced exactly.
   * A standard Web Mercator XYZ zoom, chosen by the server rather than the
   * caller: every request samples at the same zoom, the deepest the elevation
   * source serves, so two answers about the same ground are always comparable.
   * Treat it as reported, not requested.
   */
  zoom: Scalars["Int"]["output"];
};

/**
 * A single surface reading. Shared by all three terrain queries.
 *
 * A reading is reported as outside DEM coverage, with a null elevation, slope and
 * aspect, both when the point lies beyond the DEM and when the DEM tile holding it
 * could not be fetched. A query fails with INTERNAL_ERROR only when no tile at all
 * could be fetched.
 */
export type TerrainSample = {
  /**
   * Downhill aspect as a compass bearing in degrees (0-360, 0 = north); null when
   * the point falls outside DEM coverage or the surface is flat.
   */
  aspect?: Maybe<Scalars["Float"]["output"]> | undefined;
  /** Compass octant of the downhill aspect; null whenever aspect is null. */
  aspectOctant?: Maybe<AspectOctant> | undefined;
  /**
   * Distance along the geometry from its start, in meters; null outside a
   * terrainProfile result.
   *
   * It is carried per sample rather than implied by the index because
   * `spacingMeters` is a target, not a constant: every input vertex is retained, so
   * a sample immediately after a bend sits closer than the interval, and a very long
   * line is sampled more coarsely. Multiplying the index by the spacing would place
   * every sample after the first bend in the wrong place.
   */
  distanceMeters?: Maybe<Scalars["Float"]["output"]> | undefined;
  /**
   * Elevation in meters above sea level; null when the point falls outside DEM
   * coverage.
   */
  elevation?: Maybe<Scalars["Float"]["output"]> | undefined;
  /** Echo of the sampled [longitude, latitude] point (WGS 84). */
  point: Array<Scalars["Float"]["output"]>;
  /** Slope angle in degrees; null when the point falls outside DEM coverage. */
  slope?: Maybe<Scalars["Float"]["output"]> | undefined;
  /**
   * Steepness band derived from the slope, matching the steepness overlay's legend;
   * null below 25 degrees or outside DEM coverage.
   */
  steepnessBand?: Maybe<SteepnessBand> | undefined;
};

/** Input for a point terrain query. */
export type TerrainSamplesInput = {
  /**
   * Locations as [longitude, latitude] coordinate pairs (WGS 84).
   * Example: [[6.8712, 45.9231], [6.7991, 45.8915]] (Chamonix, Les Houches).
   * Must contain between 1 and 100 locations; any other count is
   * VALIDATION_FAILED at ["input", "locations"]. Each is exactly two numbers, a
   * longitude between -180 and 180 and a latitude between -90 and 90, and one that
   * is not is VALIDATION_FAILED at ["input", "locations", i]. The locations fall in
   * at most 256 distinct elevation tiles at zoom 14, counted before any is
   * fetched, and more is VALIDATION_FAILED at ["input", "locations"]; the 100
   * locations a query may carry reach at most 100.
   */
  locations: Array<Array<Scalars["Float"]["input"]>>;
};

/** Result of a point terrain query. */
export type TerrainSamplesResult = {
  /** Total number of samples returned, one per input location, in input order. */
  count: Scalars["Int"]["output"];
  /**
   * Number of samples that fall inside DEM coverage. Weight any average by this
   * rather than by count.
   */
  coveredCount: Scalars["Int"]["output"];
  /**
   * Ground resolution of one DEM pixel in meters, measured at the first sample's
   * latitude. It varies with latitude, so over a result spanning a wide range of
   * latitudes it describes the first sample's ground rather than every sample's.
   */
  resolutionMeters: Scalars["Float"]["output"];
  /** Surface readings, one per input location, in input order. */
  samples: Array<TerrainSample>;
  /**
   * Zoom level of the sampled DEM tiles, so a result can be reproduced exactly.
   * A standard Web Mercator XYZ zoom, chosen by the server rather than the
   * caller: every request samples at the same zoom, the deepest the elevation
   * source serves, so two answers about the same ground are always comparable.
   * Treat it as reported, not requested.
   */
  zoom: Scalars["Int"]["output"];
};

/** A coordinate index range with an associated tollway classification. */
export type TollwayInfo = {
  /** Start index in the coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** End index in the coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /** Whether this coordinate range crosses a tollway for the activity's mode of travel. */
  value: TollwayType;
};

/**
 * Whether a stretch of route crosses a way that charges a toll, as tagged in
 * OpenStreetMap (`toll`). Resolved per activity: a way tolled only for heavy
 * goods vehicles is not a tollway on foot, while a way tolled for everyone is.
 */
export type TollwayType =
  /** No toll on this stretch. Never reported: `tollwayInfo` lists only the stretches that cross a tollway. */
  | "NONE"
  /** This stretch crosses a way that charges a toll for the activity's mode of travel. */
  | "TOLLWAY";

/** A coordinate index range with an associated trail difficulty. */
export type TrailDifficultyInfo = {
  /** Start index in the coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** End index in the coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /** Trail difficulty for this coordinate range, on the scale matching the activity. */
  value: TrailDifficultyType;
};

/**
 * Trail difficulty as tagged in OpenStreetMap. Walking activities are graded on
 * the SAC hiking scale (`sac_scale`) and cycling activities on the mountain-biking
 * scale (`mtb:scale`); a stretch carries a value from whichever scale matches the
 * activity, and the value names its own scale.
 *
 * Most ways carry no difficulty tag at all, so UNKNOWN is the common value and
 * means "not classified", not "easy". On the SAC hiking scale a way tagged below
 * HIKING is reported as UNKNOWN too, because the routing engine does not tell it
 * apart from an untagged one.
 */
export type TrailDifficultyType =
  /** Alpine hiking. Often pathless with exposed scrambling; familiarity with exposed terrain and an ice axe may be required. */
  | "ALPINE_HIKING"
  /** Demanding alpine hiking. Frequent scrambling with climbing up to UIAA grade II; high alpine experience required. */
  | "DEMANDING_ALPINE_HIKING"
  /** Demanding mountain hiking. Partly exposed with fall hazard; hands occasionally needed; sure-footedness, good boots and alpine experience required. */
  | "DEMANDING_MOUNTAIN_HIKING"
  /** Difficult alpine hiking. Sustained exposed scrambling and climbing; mountaineering equipment and experience required. */
  | "DIFFICULT_ALPINE_HIKING"
  /** Hiking. Trail is well cleared; flat or slightly sloped, no fall hazard. */
  | "HIKING"
  /** Mountain hiking. Trail is continuous, may have exposed sections; sure-footedness required. */
  | "MOUNTAIN_HIKING"
  /** mtb:scale=0. Solid surface, mostly gravel or packed dirt; no significant obstacles. */
  | "MTB_0"
  /** mtb:scale=1. Mostly solid with loose sections and small obstacles such as roots or stones. */
  | "MTB_1"
  /** mtb:scale=2. Loose surface with larger roots and stones; occasional dismounting expected. */
  | "MTB_2"
  /** mtb:scale=3. Slippery ground with large obstacles and switchbacks; advanced technique required. */
  | "MTB_3"
  /** mtb:scale=4. Loose scree, large boulders and tight switchbacks; expert technique required. */
  | "MTB_4"
  /** mtb:scale=5. Very steep and blocked with boulders and scree; extreme technique required. */
  | "MTB_5"
  /** mtb:scale=6. Barely rideable; sustained extreme obstacles and exposure. */
  | "MTB_6"
  /** No difficulty tag on this stretch. The most common value; it carries no difficulty claim. */
  | "UNKNOWN";

/** A single named way result. */
export type Way = {
  /**
   * Activities whose routing profile accepts this way.
   *
   * Reports what was actually established, not the full catalog. Filtering the
   * search to one activity narrows this to that activity alone: the other
   * compatible ones are neither checked nor claimed, because a filtered search
   * verifies only what it was asked about. Read an absent activity as unreported
   * rather than as refused.
   */
  activityCompatible: Array<ActivitySlug>;
  /**
   * Bounding box as [minLongitude, minLatitude, maxLongitude, maxLatitude].
   * Null when the upstream geocoder returned no extent.
   */
  bounds?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /** City the way belongs to. Null when not available. */
  city?: Maybe<Scalars["String"]["output"]> | undefined;
  /**
   * Polyline coordinates as a list of [longitude, latitude] pairs; null when
   * the upstream geocoder did not provide a polyline.
   */
  coordinates?: Maybe<Array<Array<Scalars["Float"]["output"]>>> | undefined;
  /**
   * ISO 3166-1 alpha-2 country code, e.g. "FR" or "BE". Null when the
   * upstream geocoder did not resolve admin context.
   */
  country?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Localized display name of the way's country. Null when not available. */
  countryName?: Maybe<Scalars["String"]["output"]> | undefined;
  /** OSM highway tag value (e.g. path, track, footway). */
  highway: Scalars["String"]["output"];
  /** Localized display name. */
  name: Scalars["String"]["output"];
  /** Reference to the underlying OpenStreetMap feature. */
  osm: OsmRef;
  /** Representative coordinate as [longitude, latitude]. */
  point: Array<Scalars["Float"]["output"]>;
  /** Administrative region or state the way belongs to (e.g. Haute-Savoie). Null when not available. */
  region?: Maybe<Scalars["String"]["output"]> | undefined;
  /** OSM sac_scale tag value. Often null: present only where the way's data carries that tag. */
  sacScale?: Maybe<Scalars["String"]["output"]> | undefined;
  /** OSM surface tag value. Often null: present only where the way's data carries that tag. */
  surface?: Maybe<Scalars["String"]["output"]> | undefined;
};

/**
 * Classification of the kind of way a stretch of route follows: the character of
 * the path itself, rather than what it is paved with.
 */
export type WayType =
  /** Road under construction. */
  | "CONSTRUCTION"
  /** Designated cycleway. */
  | "CYCLEWAY"
  /** Ferry crossing. */
  | "FERRY"
  /** Pedestrian footway. */
  | "FOOTWAY"
  /** Walking or hiking path. */
  | "PATH"
  /** Standard road. */
  | "ROAD"
  /** State road or highway. */
  | "STATE_ROAD"
  /** Stairs or steps. */
  | "STEPS"
  /** Urban street. */
  | "STREET"
  /** Unpaved track. */
  | "TRACK"
  /** Unknown or unclassified way type. */
  | "UNKNOWN";

/** A coordinate index range with an associated way type. */
export type WayTypeInfo = {
  /** Start index in the coordinates array (inclusive). */
  fromIndex: Scalars["Int"]["output"];
  /** End index in the coordinates array (inclusive). */
  toIndex: Scalars["Int"]["output"];
  /** Way type for this coordinate range. */
  value: WayType;
};

/**
 * A service or facility available at a waypoint. An amenity is a fact about the
 * place, independent of the icon its author chose to draw it with: a waypoint drawn
 * as a hut may offer WATER, HOT_MEAL and ACCOMMODATION, and the two vocabularies
 * never substitute for one another.
 *
 * Six members (VIEWPOINT, PARKING, TOILETS, SHELTER, CABLE_CAR and
 * ACCOMMODATION) are also POICategory members. That enum classifies what a place
 * is; this one lists what a waypoint offers. Matching names do not mean matching
 * meanings, so do not map one onto the other.
 */
export type WaypointAmenity =
  /** Beds or overnight accommodation available. */
  | "ACCOMMODATION"
  /** Personal assistance or a support crew is permitted here. */
  | "ASSISTANCE"
  /** A cable car, gondola or chairlift serves this point. */
  | "CABLE_CAR"
  /** Tents may be pitched here. */
  | "CAMPING"
  /** Non-water drinks served, such as tea, coffee or soft drinks. */
  | "DRINKS"
  /** Drop bags may be deposited or collected here. */
  | "DROP_BAG"
  /** First-aid kit or basic care available, not necessarily staffed. */
  | "FIRST_AID"
  /** Solid food available, without implying a cooked meal. */
  | "FOOD"
  /** A cooked, hot meal is served. */
  | "HOT_MEAL"
  /** Luggage may be left in storage, beyond race drop bags. */
  | "LUGGAGE_STORAGE"
  /** Staffed medical post with qualified personnel. */
  | "MEDICAL"
  /** Reliable mobile network coverage at this point. */
  | "MOBILE_SIGNAL"
  /** Vehicle parking available. */
  | "PARKING"
  /** Dogs or other pets are allowed here. */
  | "PET_FRIENDLY"
  /** Picnic tables or an outdoor eating area. */
  | "PICNIC"
  /** Electric bike or vehicle charging available. */
  | "POWER_CHARGING"
  /** Public transport, such as a bus or train, serves this point. */
  | "PUBLIC_TRANSPORT"
  /** A dedicated area to sit and recover. */
  | "REST_AREA"
  /** Unstaffed shelter from weather, such as a bothy or refuge. */
  | "SHELTER"
  /** A shop where supplies can be bought. */
  | "SHOP"
  /** Showers or washing facilities. */
  | "SHOWERS"
  /** A shuttle service serves this point. */
  | "SHUTTLE"
  /** Light snacks, bars or fruit available. */
  | "SNACKS"
  /** Timing is recorded here, such as a chip mat or manual check-in. */
  | "TIMING_CHECKPOINT"
  /** Public toilets. */
  | "TOILETS"
  /** A notable view or scenic overlook. */
  | "VIEWPOINT"
  /** Waste and recycling disposal available. */
  | "WASTE"
  /** Drinking water available, from a tap, spring or refill point. */
  | "WATER"
  /** Reachable and usable by wheelchair. */
  | "WHEELCHAIR_ACCESS"
  /** Wireless internet access available. */
  | "WIFI";

/**
 * How to reach the place a waypoint marks. Deliberately flat and single-line rather
 * than a structured postal address: an itinerary waypoint is a place on a map, not
 * a billing party.
 */
export type WaypointContact = {
  /** Postal address on a single line; null when not provided. */
  address?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Absolute URL where a stay, table or slot can be booked; null when not provided. */
  bookingUrl?: Maybe<Scalars["URL"]["output"]> | undefined;
  /** Contact email address; null when not provided. */
  email?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Opening hours in free text, as published by the place itself; null when not provided. */
  openingHours?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Contact phone number, in international format where known; null when not provided. */
  phone?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Absolute URL of this place's website; null when not provided. */
  website?: Maybe<Scalars["URL"]["output"]> | undefined;
};

/** A labelled external link attached to a waypoint. */
export type WaypointLink = {
  /** Text shown for the link. */
  label: Scalars["String"]["output"];
  /** Absolute URL the link points to. */
  url: Scalars["URL"]["output"];
};

/**
 * Photos and external links attached to a waypoint. Media is referenced by URL
 * rather than uploaded: Mountaya stores the address, never the bytes.
 */
export type WaypointMedia = {
  /**
   * Labelled external links, in display order. Null when none are attached: the
   * empty case is carried as null rather than as an empty list.
   */
  links?: Maybe<Array<WaypointLink>> | undefined;
  /**
   * Photographs of the place, in display order. Null when none are attached: the
   * empty case is carried as null rather than as an empty list.
   */
  photos?: Maybe<Array<WaypointPhoto>> | undefined;
};

/** A photograph of the place a waypoint marks. */
export type WaypointPhoto = {
  /** Short caption describing the photo; null when not provided. */
  caption?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Absolute URL of the image. */
  url: Scalars["URL"]["output"];
};

/**
 * A customer-defined fact about a waypoint, carried as a labelled key-value pair.
 *
 * The shape is fixed even though the vocabulary is not: key identifies the field
 * across waypoints so it can be read programmatically, label is what a reader sees,
 * and format says how to present value without inspecting it.
 */
export type WaypointProperty = {
  /** How `value` should be rendered; null is equivalent to TEXT. */
  format?: Maybe<WaypointPropertyFormat> | undefined;
  /** Stable lowercase-slug identifier, unique within the waypoint. */
  key: Scalars["String"]["output"];
  /** Human-readable name of this field, shown to readers. */
  label: Scalars["String"]["output"];
  /** The field's value, always carried as a string. `format` says how to interpret it. */
  value: Scalars["String"]["output"];
};

/**
 * How a custom waypoint property's value should be rendered. The value is always
 * carried as a string; this says how to interpret it, so a renderer never has to
 * guess from the content.
 */
export type WaypointPropertyFormat =
  /** An RFC 3339 date-time, or a bare YYYY-MM-DD date, rendered in the reader's locale. */
  | "DATE"
  /** A distance in meters, zero or more, rendered in the reader's length unit. */
  | "DISTANCE"
  /** A duration in seconds, zero or more, rendered as hours and minutes. */
  | "DURATION"
  /** A number, rendered with the reader's locale grouping and decimal separator. */
  | "NUMBER"
  /** Plain text, rendered verbatim. */
  | "TEXT"
  /** An absolute URL, rendered as a link. */
  | "URL";

/**
 * Timing published for a waypoint: the instant a participant must have left it
 * by, and how long they are expected to spend there. A cut-off is an absolute
 * instant and nothing else.
 */
export type WaypointTiming = {
  /**
   * Absolute instant by which this waypoint must be left, as an RFC 3339 timestamp;
   * null when none is published.
   */
  cutoffAt?: Maybe<Scalars["DateTime"]["output"]> | undefined;
  /** Seconds expected to be spent here; null when no stop is planned. */
  stopDuration?: Maybe<Scalars["Int"]["output"]> | undefined;
};

/** Result of the ways target. */
export type WaysResult = {
  /**
   * Activity slug used to filter the ways, echoed back when one was supplied in
   * the input. Null when no activity filter was applied.
   */
  activityApplied?: Maybe<ActivitySlug> | undefined;
  /** Number of ways returned: the length of `ways`, at most `limit`. */
  count: Scalars["Int"]["output"];
  /** List of named ways ordered by relevance. */
  ways: Array<Way>;
};

/** Severity level of a zone annotation. */
export type ZoneLevel =
  /** Serious hazard or danger area. */
  | "DANGER"
  /** Informational notice with no hazard. */
  | "INFO"
  /** Previously reported issue that has been resolved. */
  | "RESOLVED"
  /** Moderate hazard or caution area. */
  | "WARNING";

/**
 * How a zone's area was drawn or computed. Every mode stores a single Polygon;
 * the mode records the tool that produced it, so a client can reopen the zone in
 * the same editor. A zone computed from a source is always POLYGON.
 */
export type ZoneMode =
  /** A circle around a center, stored as the polygon that traces it. */
  | "CIRCLE"
  /** Drawn freehand. */
  | "FREEHAND"
  /** Drawn vertex by vertex, or computed from a `source`. */
  | "POLYGON"
  /** A pie slice swept from a center, stored as the polygon that traces it. */
  | "SECTOR"
  /** A sensor's coverage band between two radii, stored as the polygon that traces it. */
  | "SENSOR";

/**
 * A lightweight zone reference returned by the zones target. A zone matches on
 * its name or its description, and `matchedField` says which.
 */
export type ZoneSearchResult = {
  /**
   * Zone bounding box as [minLongitude, minLatitude, maxLongitude, maxLatitude];
   * null when not available.
   */
  bounds?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /** Free-text description of the zone. Null when it has none. */
  description?: Maybe<Scalars["String"]["output"]> | undefined;
  /** Zone identifier. */
  id: Scalars["ID"]["output"];
  /**
   * Whether the zone is private. A private zone is served only to a key of the
   * organization that owns it; no other organization's key reaches it, even with
   * its id. A public one is also served by id to any other organization's key, as
   * last published, but is never listed in another organization's search results.
   */
  isPrivate: Scalars["Boolean"]["output"];
  /**
   * How serious the zone is, which is what a renderer picks its styling from. It
   * carries no access meaning.
   */
  level: ZoneLevel;
  /** Field that produced the match. */
  matchedField: MatchedField;
  /**
   * How the zone's area was drawn or computed. A zone computed from a source is
   * POLYGON.
   */
  mode: ZoneMode;
  /** Display name of the zone. */
  name: Scalars["String"]["output"];
  /**
   * Identifier of the organization that owns this zone. Null for a personal zone,
   * made from an individual account and owned by no organization.
   */
  organizationId?: Maybe<Scalars["ID"]["output"]> | undefined;
  /** Representative coordinate as [longitude, latitude]; null when not available. */
  point?: Maybe<Array<Scalars["Float"]["output"]>> | undefined;
  /**
   * Relevance rank over the zone's name and description, always greater than 0,
   * higher being a better match; a match in the name weighs twice one in the
   * description. It orders the zones section of ONE response and nothing more. The
   * value comes from whichever of two ranking passes produced the match: a
   * full-text rank, which is unbounded above though in practice below 1, or, when
   * the full-text pass matches nothing and the query is at least two characters
   * long, a fuzzy similarity of the name alone, between 0.3 and 1, the match then
   * being in the name (`matchedField` is `NAME`). The two scales differ, so a score
   * is not comparable across responses, across targets, or against a fixed threshold.
   */
  score: Scalars["Float"]["output"];
};

/** Result of the zones target. */
export type ZonesResult = {
  /** Number of zones returned: the length of `zones`, at most `limit`. */
  count: Scalars["Int"]["output"];
  /** List of zone references ordered by relevance. */
  zones: Array<ZoneSearchResult>;
};
