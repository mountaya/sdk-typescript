import type { Polygon, Position } from "geojson";
import * as z from "zod";

import type { LngLat } from "@mountaya/elements/camera";
import { EARTH_RADIUS_METERS, LATITUDE_LIMIT, LONGITUDE_LIMIT } from "@mountaya/elements/geo";
import { DEGREES_PER_TURN, DEGREES_TO_RADIANS, RADIANS_TO_DEGREES } from "@mountaya/elements/units";

// The sphere the parametric zone builders project a metric offset onto, and the angle factors
// they turn a bearing with, are imported rather than declared: a radius declared here with a
// comment saying it "matches the value the elevation profile geodesy uses" is an import's job
// done by a sentence, across a package boundary, with nothing to fail if one of them were
// improved.

/**
 * CIRCLE_SEGMENTS_DEFAULT is how many straight edges approximate a full circle
 * when the caller gives no count. 64 keeps a city-to-region radius visually round
 * without an oversized coordinate ring; the cap bounds a caller-supplied value.
 */
const CIRCLE_SEGMENTS_DEFAULT = 64;
const CIRCLE_SEGMENTS_MIN = 8;
const CIRCLE_SEGMENTS_MAX = 512;

/**
 * ARC_POINTS_DEFAULT is how many points sample a sector/sensor arc when the
 * caller gives no count. 32 traces a smooth arc across a typical bearing span; the
 * cap bounds a caller-supplied value. It counts the points ALONG the arc (the
 * sweep is sampled at arcPoints positions inclusive of both bearings).
 */
const ARC_POINTS_DEFAULT = 32;
const ARC_POINTS_MIN = 2;
const ARC_POINTS_MAX = 512;

/**
 * RING_POSITIONS_MIN is the fewest positions a polygon's ring holds: three corners and the first
 * one again, which closes it (RFC 7946, section 3.1.6).
 */
const RING_POSITIONS_MIN = 4;

/**
 * isPosition reports whether a value is a GeoJSON position: a longitude and a latitude at least,
 * every member a finite number.
 */
const isPosition = (value: unknown): value is Position =>
  Array.isArray(value) &&
  value.length >= 2 &&
  value.every((member) => typeof member === "number" && Number.isFinite(member));

/**
 * isPolygonGeometry reports whether a value is a GeoJSON Polygon a zone can be drawn from: its
 * `type` says so, and it holds at least one ring, every ring a list of four positions or more.
 *
 * It is the check a zone's geometry passes where it enters the studio from outside its own
 * types: a tool's input, which an agent may write by hand, and an isochrone the Data API
 * answers. It reads the shape and no more. Whether a ring closes on its first position, winds
 * the right way or crosses itself is the API's to refuse, which holds the geometry it stores.
 */
export const isPolygonGeometry = (value: unknown): value is Polygon => {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  if (!("type" in value) || value.type !== "Polygon" || !("coordinates" in value)) {
    return false;
  }

  const rings = value.coordinates;

  return (
    Array.isArray(rings) &&
    rings.length > 0 &&
    rings.every(
      (ring) => Array.isArray(ring) && ring.length >= RING_POSITIONS_MIN && ring.every(isPosition),
    )
  );
};

/**
 * POLYGON_GEOMETRY_REFUSAL is what a refused zone geometry answers: the shape
 * {@link isPolygonGeometry} holds a value to, and the closing position the API asks of a ring
 * beyond it.
 */
const POLYGON_GEOMETRY_REFUSAL =
  "a zone geometry is a GeoJSON Polygon whose `coordinates` hold at least one ring, each ring " +
  "four or more [longitude, latitude] positions, the last repeating the first";

/**
 * polygonGeometrySchema is the GeoJSON geometry a zone carries: a Polygon, which every zone mode
 * draws (circle, polygon, sector, sensor, freehand).
 *
 * It holds the value to {@link isPolygonGeometry}: the kind, at least one ring, and four
 * positions of finite numbers or more in every ring. A geometry reaches a zone tool from a draw
 * engine and from a caller's own hand alike, an agent's among them, so the shape is read here
 * and a Polygon with no coordinates never arms a draw or reaches a request. A refusal reads
 * {@link POLYGON_GEOMETRY_REFUSAL}.
 */
export const polygonGeometrySchema = z.custom<Polygon>(isPolygonGeometry, {
  error: POLYGON_GEOMETRY_REFUSAL,
});

/**
 * wrapZoneGeometryPastRange answers a zone's Polygon inside -180 and 180 where it lies whole
 * past that range, and as it is written otherwise.
 *
 * A zone astride the antimeridian is one ring whose longitudes run past 180, or below -180
 * ({@link zoneCircleGeometry}), and an editor answers a ring on whichever copy of the world its
 * reader dragged it over. A ring from 170 to 175 dragged fourteen degrees east is answered from
 * 184 to 189: no longitude of it is inside the range, and the same place is written from -176 to
 * -171. So a Polygon whose every longitude is above 180 loses whole turns, and one whose every
 * longitude is below -180 gains them, as many as bring its nearest edge inside the range and the
 * same number for every position of every ring.
 *
 * A Polygon that straddles the antimeridian keeps the side its builder or its edit gave it, and
 * so does one that touches the line: neither lies whole past the range, and moved by a turn it
 * would straddle the other end. It is answered by identity, as is a Polygon inside the range,
 * one that holds no position and one that holds a longitude that is no finite number.
 *
 * It is read where the studio takes an editor's answer: {@link recordZoneDraftChange} for a
 * draft the map reports, and `studio.zone.editCommit` for the shape it saves.
 *
 * @param geometry The Polygon as an editor answers it, its longitudes continuous.
 * @returns The same shape with every longitude moved by the same whole number of turns, or
 * `geometry` itself where nothing moves. Latitudes and any member past the second are kept.
 *
 * @example
 * ```ts
 * import { wrapZoneGeometryPastRange } from "@mountaya/studio";
 *
 * // A zone dragged east across the antimeridian is answered on the copy it was dragged over.
 * const recorded = wrapZoneGeometryPastRange({
 *   coordinates: [
 *     [
 *       [184, -17],
 *       [189, -17],
 *       [189, -16],
 *       [184, -17],
 *     ],
 *   ],
 *   type: "Polygon",
 * });
 *
 * recorded.coordinates[0]; // [[-176, -17], [-171, -17], [-171, -16], [-176, -17]]
 * ```
 */
export const wrapZoneGeometryPastRange = (geometry: Polygon): Polygon => {
  let west = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  for (const ring of geometry.coordinates) {
    for (const [longitude = Number.NaN] of ring) {
      if (!Number.isFinite(longitude)) {
        return geometry;
      }

      west = Math.min(west, longitude);
      east = Math.max(east, longitude);
    }
  }

  // No position at all leaves west above east, and both comparisons below false.
  let turns = 0;
  if (west > LONGITUDE_LIMIT && west <= east) {
    turns = -Math.ceil((west - LONGITUDE_LIMIT) / DEGREES_PER_TURN);
  } else if (east < -LONGITUDE_LIMIT && west <= east) {
    turns = Math.ceil((-LONGITUDE_LIMIT - east) / DEGREES_PER_TURN);
  }

  if (turns === 0) {
    return geometry;
  }

  const shift = turns * DEGREES_PER_TURN;

  return {
    ...geometry,
    coordinates: geometry.coordinates.map((ring) =>
      ring.map(([longitude = 0, ...rest]) => [longitude + shift, ...rest]),
    ),
  };
};

/**
 * lngLatSchema is a [lng, lat] center point for a parametric builder, bounded to
 * the valid WGS84 range so an out-of-range coordinate is rejected at the boundary
 * the same way the terrain samplers bound their point.
 */
const lngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/**
 * LngLat is the package's `[lng, lat]` pair, re-exported beside the schema that BOUNDS one.
 *
 * The schema above and this type answer different questions. `lngLatSchema` rejects an
 * out-of-range coordinate at the boundary; the type says the value is two numbers. Deriving
 * the type from the schema would have produced a third structurally identical tuple with a
 * name already spoken for twice.
 */
export type { LngLat } from "@mountaya/elements/geo";

/**
 * radiusMetersSchema is a strictly-positive radius in meters. A non-positive
 * radius cannot describe an area, so it is rejected rather than collapsing the
 * geometry to its center.
 */
const radiusMetersSchema = z.number().positive();

/**
 * bearingSchema is a compass bearing in degrees (0 = north, clockwise), bounded
 * to a full turn. The sector/sensor builders normalise the start→end sweep
 * internally, so the two bounds only reject a wildly out-of-range value.
 */
const bearingSchema = z.number().min(0).max(DEGREES_PER_TURN);

/**
 * ZonePole names one of the planet's two poles: `north`, at latitude 90, and `south`, at -90.
 */
export type ZonePole = "north" | "south";

/** poleNames is each pole as a refusal's sentence writes it. */
const poleNames = { north: "North Pole", south: "South Pole" } as const satisfies Record<
  ZonePole,
  string
>;

/**
 * zoneReachPole names the pole a parametric zone's reach holds, or null when it holds none.
 *
 * A reach is what a shape sweeps from its center: the disc of a circle, the slice of a sector,
 * and for a sensor the slice out to its outer radius, the part nearer than its inner radius
 * included. It holds a pole when the pole is no farther from the center than the reach is long,
 * on the sphere of radius `EARTH_RADIUS_METERS`, and the pole's bearing, due north for the one
 * and due south for the other, is within the sweep, both of its ends included. A circle sweeps
 * every bearing, and a shape centred on a pole holds it whatever its sweep.
 *
 * It answers for a center on the sphere and a reach that is a length. A center whose latitude
 * is no number within -90 and 90 is no point of the sphere, and a reach that is no number is no
 * length: each answers null, and the schema that bounds the member refuses it under its own
 * name, with no pole named beside it. An infinite reach holds the nearer pole within its sweep.
 *
 * A ring round a pole is no shape a planar reader draws. Its longitudes, counted on from its
 * center's, run a whole turn and its closing edge steps back across the map, so a map, an
 * editor and a tile draw a band where the caller meant a cap. A sensor whose band lies beyond
 * the pole breaks the same way: its arcs cross the meridian behind the pole, where a longitude
 * counted on from the center's jumps a turn. So the parametric schemas refuse such a reach,
 * with the pole named ({@link zoneCircleParamsSchema}, {@link zoneSectorParamsSchema},
 * {@link zoneSensorParamsSchema}), and `studio.zone.editPropose` answers `invalid-input`.
 *
 * @param center The shape's center, `[longitude, latitude]` in degrees.
 * @param reachMeters How far the shape reaches from its center, in meters: the radius of a
 * circle or a sector, and a sensor's outer radius.
 * @param sweep The bearings a sector or a sensor sweeps between, in degrees clockwise from
 * north, read clockwise from `bearingStart` and as a full turn where the two are equal. Left
 * out for a circle.
 * @returns The pole the reach holds, the nearer one where it holds both, or null.
 *
 * @example
 * ```ts
 * import { zoneReachPole } from "@mountaya/studio";
 *
 * zoneReachPole([20, 60], 3_400_000); // "north": the pole is about 3336 km away
 * zoneReachPole([20, 60], 3_400_000, { bearingStart: 45, bearingEnd: 135 }); // null
 * ```
 */
export const zoneReachPole = (
  center: LngLat,
  reachMeters: number,
  sweep?: { readonly bearingEnd: number; readonly bearingStart: number } | undefined,
): ZonePole | null => {
  const [, latitude] = center;
  // Written as the range a latitude is within, so a latitude that is no number is outside it.
  const onSphere = latitude >= -LATITUDE_LIMIT && latitude <= LATITUDE_LIMIT;
  if (!onSphere || Number.isNaN(reachMeters)) {
    return null;
  }

  const north = { bearing: 0, degrees: LATITUDE_LIMIT - latitude, pole: "north" } as const;
  const south = {
    bearing: DEGREES_PER_TURN / 2,
    degrees: LATITUDE_LIMIT + latitude,
    pole: "south",
  } as const;

  // The nearer pole first, so a reach that holds both names the one its ring breaks at first.
  for (const { bearing, degrees, pole } of latitude >= 0 ? [north, south] : [south, north]) {
    const distanceMeters = degrees * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS;
    if (reachMeters < distanceMeters) {
      continue;
    }

    // From a pole every bearing leads away from it, so a center on one has no sweep to read.
    if (sweep === undefined || degrees <= 0) {
      return pole;
    }

    const fromStart =
      (((bearing - sweep.bearingStart) % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;
    if (fromStart <= sweepDegrees(sweep.bearingStart, sweep.bearingEnd)) {
      return pole;
    }
  }

  return null;
};

/**
 * refusePoleInReach refuses, on the member that states the reach, a parametric zone whose reach
 * holds a pole ({@link zoneReachPole}). The sentence names the pole and says what to change.
 */
const refusePoleInReach = (
  issueCtx: z.RefinementCtx,
  member: "outerRadiusMeters" | "radiusMeters",
  pole: ZonePole | null,
): void => {
  if (pole === null) {
    return;
  }

  issueCtx.addIssue({
    code: "custom",
    message: `the reach holds the ${poleNames[pole]}, and a ring round a pole is no shape a map draws: shorten the radius, or move the center away from the pole`,
    path: [member],
  });
};

/**
 * zoneCircleParamsSchema validates the parametric inputs to a circle zone: a center [lng, lat],
 * a positive radius in meters, and an optional edge count. It is the Zod source of truth shared
 * by the runtime builder, its TS type, and the JSON Schema the agent tool hands a model, so
 * "blast radius / danger radius / exclusion radius from a point + radius" is one validated
 * shape end to end.
 *
 * A circle whose reach holds a pole is refused on `radiusMeters`, with the pole named
 * ({@link zoneReachPole}).
 */
export const zoneCircleParamsSchema = z
  .object({
    center: lngLatSchema,
    radiusMeters: radiusMetersSchema,
    segments: z.number().int().min(CIRCLE_SEGMENTS_MIN).max(CIRCLE_SEGMENTS_MAX).optional(),
  })
  .superRefine((params, issueCtx) => {
    refusePoleInReach(issueCtx, "radiusMeters", zoneReachPole(params.center, params.radiusMeters));
  });

/**
 * ZoneCircleParams is the parametric circle input, derived from
 * zoneCircleParamsSchema.
 */
export type ZoneCircleParams = z.infer<typeof zoneCircleParamsSchema>;

/**
 * zoneSectorParamsSchema validates the parametric inputs to a sector (pie-slice)
 * zone: a center, a positive radius, the start and end compass bearings of the
 * sweep, and an optional arc-point count. It backs "avalanche aspect / wind /
 * search bearing / line-of-sight cone from a center + bearing range + radius".
 *
 * A sector whose reach holds a pole, the pole within its sweep and its radius, is refused on
 * `radiusMeters`, with the pole named ({@link zoneReachPole}).
 */
export const zoneSectorParamsSchema = z
  .object({
    arcPoints: z.number().int().min(ARC_POINTS_MIN).max(ARC_POINTS_MAX).optional(),
    bearingEnd: bearingSchema,
    bearingStart: bearingSchema,
    center: lngLatSchema,
    radiusMeters: radiusMetersSchema,
  })
  .superRefine((params, issueCtx) => {
    refusePoleInReach(
      issueCtx,
      "radiusMeters",
      zoneReachPole(params.center, params.radiusMeters, params),
    );
  });

/**
 * ZoneSectorParams is the parametric sector input, derived from
 * zoneSectorParamsSchema.
 */
export type ZoneSectorParams = z.infer<typeof zoneSectorParamsSchema>;

/**
 * zoneSensorParamsSchema validates the parametric inputs to a sensor (annular sector or
 * swept-coverage) zone: a center, an inner and outer radius, the start and end bearings of the
 * sweep, and an optional arc-point count. A refine enforces the outer radius exceeds the inner
 * so the annulus has positive width. It backs "antenna / drone / observation coverage": the
 * same swept-polygon family TerraDrawSensorMode draws interactively, expressed as a closed form
 * the agent can specify directly.
 *
 * A sensor whose reach holds a pole, the pole within its sweep and its outer radius, is refused
 * on `outerRadiusMeters`, with the pole named ({@link zoneReachPole}).
 */
export const zoneSensorParamsSchema = z
  .object({
    arcPoints: z.number().int().min(ARC_POINTS_MIN).max(ARC_POINTS_MAX).optional(),
    bearingEnd: bearingSchema,
    bearingStart: bearingSchema,
    center: lngLatSchema,
    innerRadiusMeters: radiusMetersSchema,
    outerRadiusMeters: radiusMetersSchema,
  })
  .refine((params) => params.outerRadiusMeters > params.innerRadiusMeters, {
    message: "sensor outer radius must exceed inner radius",
  })
  .superRefine((params, issueCtx) => {
    refusePoleInReach(
      issueCtx,
      "outerRadiusMeters",
      zoneReachPole(params.center, params.outerRadiusMeters, params),
    );
  });

/**
 * ZoneSensorParams is the parametric sensor input, derived from
 * zoneSensorParamsSchema.
 */
export type ZoneSensorParams = z.infer<typeof zoneSensorParamsSchema>;

/**
 * offsetPosition is the [lng, lat] reached by travelling distanceMeters from origin along
 * bearingDeg (0 = north, clockwise), on a sphere of radius EARTH_RADIUS_METERS, with its
 * longitude counted on from the origin's: past 180 where the way crosses the antimeridian
 * eastward, and below -180 where it crosses westward.
 *
 * It is what a ring is built from. Every position of a zone's ring is offset from one center, so
 * two neighbours on the ring stand a fraction of a turn apart and never on opposite edges of the
 * map. The longitude is never further than half a turn from the origin's, so it stays within
 * -360 and 360 for an origin within -180 and 180.
 */
const offsetPosition = (origin: LngLat, distanceMeters: number, bearingDeg: number): LngLat => {
  const angular = distanceMeters / EARTH_RADIUS_METERS;
  const bearing = bearingDeg * DEGREES_TO_RADIANS;
  const lat1 = origin[1] * DEGREES_TO_RADIANS;
  const lng1 = origin[0] * DEGREES_TO_RADIANS;

  const sinLat1 = Math.sin(lat1);
  const cosLat1 = Math.cos(lat1);
  const sinAngular = Math.sin(angular);
  const cosAngular = Math.cos(angular);

  const lat2 = Math.asin(sinLat1 * cosAngular + cosLat1 * sinAngular * Math.cos(bearing));
  const lng2 =
    lng1 +
    Math.atan2(Math.sin(bearing) * sinAngular * cosLat1, cosAngular - sinLat1 * Math.sin(lat2));

  return [lng2 * RADIANS_TO_DEGREES, lat2 * RADIANS_TO_DEGREES];
};

/**
 * destinationPoint returns the [lng, lat] reached by travelling distanceMeters from origin along
 * bearingDeg (0 = north, clockwise), on a sphere of radius EARTH_RADIUS_METERS.
 *
 * It is the spherical law-of-cosines destination formula, the great-circle model the haversine
 * distance uses, inverted. An offset is therefore geodesically reasonable at the city-to-region
 * radii a zone covers, well within a degree of the planar approximation the rest of the studio
 * relies on.
 *
 * It answers one position, so its longitude is brought within -180 (included) and 180
 * (excluded): 50 km east of `[179.9, 0]` is near `[-179.65, 0]`. A ring is another matter. The
 * builders below offset every position of a ring from its center and keep each longitude
 * counted on from the center's ({@link zoneCircleGeometry}), since two positions wrapped one by
 * one land on opposite edges of the map.
 */
export const destinationPoint = (
  origin: LngLat,
  distanceMeters: number,
  bearingDeg: number,
): Position => {
  const [lng, lat] = offsetPosition(origin, distanceMeters, bearingDeg);
  const wrapped = (((lng + 540) % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;

  return [wrapped - 180, lat];
};

/**
 * sweepDegrees normalises a start→end bearing sweep to a positive span in
 * [0, 360]: a sweep whose end is at or below its start wraps forward through
 * north (a 350→10 sweep spans 20°, not -340°), and an exactly-equal pair is read
 * as a full turn so "0 to 0" / "180 to 180" describes the whole circle rather
 * than a degenerate slice. The builders walk start + this span so the arc always
 * runs the short clockwise way the bearings name.
 */
const sweepDegrees = (bearingStartDeg: number, bearingEndDeg: number): number => {
  const raw = bearingEndDeg - bearingStartDeg;
  const wrapped = ((raw % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;

  return wrapped === 0 ? DEGREES_PER_TURN : wrapped;
};

/**
 * closeRing appends the first coordinate to the end of a coordinate list so it
 * forms a closed linear ring (RFC-7946 requires a Polygon ring's first and last
 * positions to be identical). The input must hold at least one coordinate.
 */
const closeRing = (coordinates: Position[]): Position[] => {
  const first = coordinates[0];
  if (!first) {
    return coordinates;
  }

  return [...coordinates, first];
};

/**
 * zoneCircleGeometry builds a GeoJSON Polygon approximating a geodesic circle of radiusMeters
 * around center, sampled at `segments` evenly spaced bearings. The ring is closed: its last
 * position repeats its first. It is the geometry behind a circle zone (a blast, danger or
 * exclusion radius), shared by the agent's parametric proposal and any in-app default, and the
 * shape the TerraDraw circle mode draws interactively.
 *
 * A ring's longitudes are counted on from its center's, in this builder and in
 * {@link zoneSectorGeometry} and {@link zoneSensorGeometry}. A zone astride the antimeridian is
 * therefore one ring whose longitudes run past 180, or below -180: a circle of 50 km around
 * `[179.9, -16.8]` spans about 179.43 to 180.37. No two neighbours on a ring stand half a turn
 * apart, so a planar reader (a map, a geometry column) draws the disc, where a ring wrapped
 * position by position jumps across the map and encloses every other longitude. A reader that
 * needs each longitude within -180 and 180 brings it back by whole turns, and cuts the shape at
 * the antimeridian if it needs a ring to stay on one side.
 *
 * A circle that holds a pole is outside the rule: its ring goes once round the pole, and no
 * planar ring states that. {@link zoneCircleParamsSchema} refuses one, as the sector's and the
 * sensor's schemas refuse theirs ({@link zoneReachPole}), so a builder is handed parameters its
 * schema took and checks none of this again.
 */
export const zoneCircleGeometry = (params: ZoneCircleParams): Polygon => {
  const segments = params.segments ?? CIRCLE_SEGMENTS_DEFAULT;
  const step = DEGREES_PER_TURN / segments;
  const ring: Position[] = [];
  for (let index = 0; index < segments; index += 1) {
    ring.push(offsetPosition(params.center, params.radiusMeters, index * step));
  }

  return { coordinates: [closeRing(ring)], type: "Polygon" };
};

/**
 * zoneSectorGeometry builds a GeoJSON Polygon pie-slice: the center, an arc of
 * `arcPoints` positions swept from bearingStart to bearingEnd at radiusMeters,
 * and back to the center. The ring is explicitly closed. It is the geometry behind a sector
 * zone: an avalanche-aspect band, a search-bearing or line-of-sight cone.
 *
 * A full-turn sweep (equal bearings, or 0 and 360) is the disc, and answers the ring
 * {@link zoneCircleGeometry} builds, in `arcPoints` edges and never fewer than a circle takes.
 * Built as a slice it would run out to the arc along one radius and back along the same one,
 * a ring that touches itself.
 */
export const zoneSectorGeometry = (params: ZoneSectorParams): Polygon => {
  const arcPoints = params.arcPoints ?? ARC_POINTS_DEFAULT;
  const span = sweepDegrees(params.bearingStart, params.bearingEnd);
  if (span === DEGREES_PER_TURN) {
    return zoneCircleGeometry({
      center: params.center,
      radiusMeters: params.radiusMeters,
      segments: Math.max(arcPoints, CIRCLE_SEGMENTS_MIN),
    });
  }

  const step = span / (arcPoints - 1);

  const ring: Position[] = [params.center];
  for (let index = 0; index < arcPoints; index += 1) {
    ring.push(
      offsetPosition(params.center, params.radiusMeters, params.bearingStart + index * step),
    );
  }

  return { coordinates: [closeRing(ring)], type: "Polygon" };
};

/**
 * zoneSensorGeometry builds a GeoJSON Polygon annular sector (a swept-coverage
 * "sensor" footprint): the outer arc swept from bearingStart to bearingEnd at
 * outerRadiusMeters, then the inner arc swept back at innerRadiusMeters, closing
 * the band. The ring is explicitly closed. It is the geometry behind a sensor zone: an
 * antenna, a drone or an observation coverage footprint, the closed-form expression of the
 * swept polygon TerraDrawSensorMode draws interactively.
 *
 * A full-turn sweep answers one ring, cut by a slit along the start bearing: the outer circle,
 * in along that radius, the inner circle backwards, and out along the same radius. The ring
 * touches itself along the slit, and the band it encloses has no gap but that cut. It is not a
 * Polygon of two rings, the inner circle as a hole: a zone's shape is one ring, and the zone
 * editor holds no ring with a hole.
 */
export const zoneSensorGeometry = (params: ZoneSensorParams): Polygon => {
  const arcPoints = params.arcPoints ?? ARC_POINTS_DEFAULT;
  const span = sweepDegrees(params.bearingStart, params.bearingEnd);
  const step = span / (arcPoints - 1);

  const ring: Position[] = [];
  // Outer arc, start → end.
  for (let index = 0; index < arcPoints; index += 1) {
    ring.push(
      offsetPosition(params.center, params.outerRadiusMeters, params.bearingStart + index * step),
    );
  }

  // Inner arc, end → start, so the band closes back on itself.
  for (let index = arcPoints - 1; index >= 0; index -= 1) {
    ring.push(
      offsetPosition(params.center, params.innerRadiusMeters, params.bearingStart + index * step),
    );
  }

  return { coordinates: [closeRing(ring)], type: "Polygon" };
};
