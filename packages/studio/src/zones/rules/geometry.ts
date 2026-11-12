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
 * OUTLINE_CLEARANCE_DEGREES is the least two parts of a built outline stand apart, on the plane
 * of longitude and latitude a zone is stored on: a hundred-thousandth of a degree, about a meter
 * on the ground.
 *
 * A zone's outline may not cross itself, retrace itself or repeat a position, and the API refuses
 * one that does when the zone is saved. So the builders keep every part of a ring this far from
 * every other: positions nearer than this are one position, a sweep whose two ends come this
 * near each other is the whole turn, and a shape thinner than this encloses nothing a zone is
 * stored as.
 *
 * The bound is set by the two readers a built outline goes through. An outline is drawn and
 * saved at nine decimals of a degree, so two positions nearer than a billionth of one are one
 * position by then. And the zone editor opens a circle, a sector or a sensor only if TerraDraw
 * judges that its ring does not cross itself, which TerraDraw works out from the lines through
 * its edges, written in whole degrees: under about a meter of edge the rounding of that
 * arithmetic outweighs the edge, and a ring that crosses nothing is refused as one that does. At
 * this clearance every shape a schema takes is one both readers take.
 */
const OUTLINE_CLEARANCE_DEGREES = 1e-5;

/** planarSpan is how far two positions stand apart on the plane, in degrees. */
const planarSpan = (first: LngLat, second: LngLat): number =>
  Math.hypot(second[0] - first[0], second[1] - first[1]);

/**
 * offEdge is how far a position stands from the edge between `start` and `end`, on the plane and
 * in degrees: from the nearest point of the edge, one of its ends where the position lies past
 * it.
 */
const offEdge = (position: LngLat, start: LngLat, end: LngLat): number => {
  const along = [end[0] - start[0], end[1] - start[1]] as const;
  const length = along[0] ** 2 + along[1] ** 2;
  if (length === 0) {
    return planarSpan(position, start);
  }

  const reached = Math.min(
    1,
    Math.max(
      0,
      ((position[0] - start[0]) * along[0] + (position[1] - start[1]) * along[1]) / length,
    ),
  );

  return planarSpan(position, [start[0] + reached * along[0], start[1] + reached * along[1]]);
};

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
 * measured reports whether every value a builder measures a shape from is a finite number. A
 * value that is none is refused by the schema that bounds its member, under that member's name,
 * and nothing is built from it to judge.
 */
const measured = (...values: readonly number[]): boolean => values.every(Number.isFinite);

/**
 * holdsNoArea reports whether a built ring, as its positions before the closing one, encloses
 * nothing a zone is stored as: fewer than three positions stand apart
 * ({@link OUTLINE_CLEARANCE_DEGREES}), or the ring is thinner than that clearance, read as its
 * area over its length, which for a sliver is a quarter of its width.
 *
 * It is what a circle of next to no radius, a sweep of next to no angle and a band of next to no
 * width come to, and so does a sector that reaches the far side of the planet, where every
 * bearing arrives at one place.
 */
const holdsNoArea = (ring: readonly LngLat[]): boolean => {
  if (ring.length < RING_POSITIONS_MIN - 1) {
    return true;
  }

  let doubledArea = 0;
  let length = 0;
  for (const [index, position] of ring.entries()) {
    const next = ring[(index + 1) % ring.length] ?? position;
    doubledArea += position[0] * next[1] - next[0] * position[1];
    length += planarSpan(position, next);
  }

  return Math.abs(doubledArea) / 2 / length < OUTLINE_CLEARANCE_DEGREES / 4;
};

/**
 * refuseNoArea refuses, on the member that states the reach, a parametric zone whose ring
 * encloses nothing a zone is stored as ({@link holdsNoArea}). The sentence says what to change.
 */
const refuseNoArea = (
  issueCtx: z.RefinementCtx,
  member: "outerRadiusMeters" | "radiusMeters",
  ring: readonly LngLat[],
  remedy: string,
): void => {
  if (!holdsNoArea(ring)) {
    return;
  }

  issueCtx.addIssue({
    code: "custom",
    message: `the shape is too small to enclose an area a zone is stored as: ${remedy}`,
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
 * ({@link zoneReachPole}), and so is one too small to enclose an area a zone is stored as, a
 * circle under about a meter across.
 */
export const zoneCircleParamsSchema = z
  .object({
    center: lngLatSchema,
    radiusMeters: radiusMetersSchema,
    segments: z.number().int().min(CIRCLE_SEGMENTS_MIN).max(CIRCLE_SEGMENTS_MAX).optional(),
  })
  .superRefine((params, issueCtx) => {
    const pole = zoneReachPole(params.center, params.radiusMeters);
    refusePoleInReach(issueCtx, "radiusMeters", pole);
    // A reach that holds a pole is refused above, and its ring is no shape to judge.
    if (
      pole === null &&
      measured(...params.center, params.radiusMeters) &&
      params.radiusMeters > 0
    ) {
      refuseNoArea(issueCtx, "radiusMeters", circleRing(params), "lengthen the radius");
    }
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
 * `radiusMeters`, with the pole named ({@link zoneReachPole}). So is one too small to enclose an
 * area a zone is stored as: a radius or a sweep that leaves the slice under about a meter
 * across, and a radius that reaches the far side of the planet, where the arc is one place.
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
    const pole = zoneReachPole(params.center, params.radiusMeters, params);
    refusePoleInReach(issueCtx, "radiusMeters", pole);
    // A reach that holds a pole is refused above, and its ring is no shape to judge.
    if (
      pole === null &&
      measured(...params.center, params.radiusMeters, params.bearingStart, params.bearingEnd) &&
      params.radiusMeters > 0
    ) {
      refuseNoArea(
        issueCtx,
        "radiusMeters",
        sectorRing(params),
        "lengthen the radius, or widen the sweep",
      );
    }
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
 * on `outerRadiusMeters`, with the pole named ({@link zoneReachPole}). So is one too small to
 * enclose an area a zone is stored as: an outer radius, a sweep or a band between the two radii
 * that leaves the footprint under about a meter across.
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
    const pole = zoneReachPole(params.center, params.outerRadiusMeters, params);
    refusePoleInReach(issueCtx, "outerRadiusMeters", pole);
    // A reach that holds a pole, and a band whose outer radius does not exceed its inner one,
    // are each refused above under their own sentence, and neither is a shape to judge.
    if (
      pole === null &&
      measured(
        ...params.center,
        params.innerRadiusMeters,
        params.outerRadiusMeters,
        params.bearingStart,
        params.bearingEnd,
      ) &&
      params.innerRadiusMeters > 0 &&
      params.outerRadiusMeters > params.innerRadiusMeters
    ) {
      refuseNoArea(
        issueCtx,
        "outerRadiusMeters",
        sensorRing(params),
        "lengthen the outer radius, widen the sweep, or widen the band between the two radii",
      );
    }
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
 * standingApart answers a ring's positions with every one that stands nearer than
 * {@link OUTLINE_CLEARANCE_DEGREES} to the one kept before it left out, and so the last ones
 * that stand that near the first, which the closing edge would run back onto.
 *
 * A shape sampled finer than it is wide lands several samples on one place: an arc swept through
 * next to no angle, a circle a few meters across cut into hundreds of edges, the inner arc of a
 * band whose inner radius is next to nothing. Left in, each would be a position repeating the
 * one before it. A ring whose positions all stand apart is answered as it came.
 */
const standingApart = (positions: readonly LngLat[]): LngLat[] => {
  const kept: LngLat[] = [];
  for (const position of positions) {
    const last = kept.at(-1);
    if (last === undefined || planarSpan(last, position) >= OUTLINE_CLEARANCE_DEGREES) {
      kept.push(position);
    }
  }

  const [first] = kept;
  let last = kept.at(-1);
  while (
    first !== undefined &&
    last !== undefined &&
    kept.length > 1 &&
    planarSpan(first, last) < OUTLINE_CLEARANCE_DEGREES
  ) {
    kept.pop();
    last = kept.at(-1);
  }

  return kept;
};

/**
 * comesRound reports whether an arc swept from `bearingStart` through `span` degrees at
 * `radiusMeters` comes back round to where it began: a whole turn, or a sweep whose far end
 * lands within {@link OUTLINE_CLEARANCE_DEGREES} of the radius it set out along while the middle
 * of the arc stands clear of it.
 *
 * The two radial edges of such a sweep lie along each other, so a ring that ran out along one
 * and back along the other would retrace itself. The middle is read to tell that sweep from one
 * of next to no angle, or at next to no radius, whose ends are near each other because the
 * whole arc is one place.
 */
const comesRound = (
  center: LngLat,
  radiusMeters: number,
  bearingStart: number,
  span: number,
): boolean => {
  if (span === DEGREES_PER_TURN) {
    return true;
  }

  const first = offsetPosition(center, radiusMeters, bearingStart);
  const last = offsetPosition(center, radiusMeters, bearingStart + span);
  const middle = offsetPosition(center, radiusMeters, bearingStart + span / 2);
  const mouth = Math.min(offEdge(last, center, first), offEdge(first, center, last));

  return (
    mouth < OUTLINE_CLEARANCE_DEGREES && offEdge(middle, center, first) >= OUTLINE_CLEARANCE_DEGREES
  );
};

/** arcOf samples an arc at `points` evenly spaced bearings, both of its ends among them. */
const arcOf = (
  center: LngLat,
  radiusMeters: number,
  bearingStart: number,
  span: number,
  points: number,
): LngLat[] => {
  const step = span / (points - 1);
  const arc: LngLat[] = [];
  for (let index = 0; index < points; index += 1) {
    arc.push(offsetPosition(center, radiusMeters, bearingStart + index * step));
  }

  return arc;
};

/** circleRing is a circle's ring before its closing position ({@link zoneCircleGeometry}). */
const circleRing = (params: ZoneCircleParams): LngLat[] => {
  const segments = params.segments ?? CIRCLE_SEGMENTS_DEFAULT;
  const step = DEGREES_PER_TURN / segments;
  const ring: LngLat[] = [];
  for (let index = 0; index < segments; index += 1) {
    ring.push(offsetPosition(params.center, params.radiusMeters, index * step));
  }

  return standingApart(ring);
};

/** sectorRing is a sector's ring before its closing position ({@link zoneSectorGeometry}). */
const sectorRing = (params: ZoneSectorParams): LngLat[] => {
  const arcPoints = params.arcPoints ?? ARC_POINTS_DEFAULT;
  const span = sweepDegrees(params.bearingStart, params.bearingEnd);
  if (comesRound(params.center, params.radiusMeters, params.bearingStart, span)) {
    return circleRing({
      center: params.center,
      radiusMeters: params.radiusMeters,
      segments: Math.max(arcPoints, CIRCLE_SEGMENTS_MIN),
    });
  }

  return standingApart([
    params.center,
    ...arcOf(params.center, params.radiusMeters, params.bearingStart, span, arcPoints),
  ]);
};

/**
 * SLIT_WIDTH_DEGREES is how far apart the two edges of a full-turn sensor's slit stand where
 * they are nearest, at the inner radius: two clearances ({@link OUTLINE_CLEARANCE_DEGREES}),
 * about two meters. The second clearance is the slit's margin: a slit cut exactly one clearance
 * wide would be left short of it by the rounding of its own positions.
 */
const SLIT_WIDTH_DEGREES = 2 * OUTLINE_CLEARANCE_DEGREES;

/**
 * SLIT_HALF_ANGLE_MAX is the widest a slit opens to either side of the start bearing, in
 * degrees. The edges of a slit converge on the center, so the nearer the inner circle is to the
 * slit's own width, the wider the slit has to open to keep its edges apart there. An inner
 * circle that asks for more than this is under a few meters across, and is no hole a ring goes
 * round.
 */
const SLIT_HALF_ANGLE_MAX = 45;

/** The most times {@link slitHalfAngle} widens a slit before it answers that none fits. */
const SLIT_WIDENINGS_MAX = 8;

/**
 * slitHalfAngle is how far to either side of `bearingStart` a full-turn sensor's slit opens, in
 * degrees, or null where its inner circle is too small to cut a slit beside.
 *
 * The slit's two edges run from the inner radius out to the outer one, at this angle to either
 * side of the start bearing. They converge on the center, so they are nearest at the inner
 * radius, and the angle is the least that keeps them {@link SLIT_WIDTH_DEGREES} apart there, on
 * the plane the outline is stored on. A degree of longitude is shorter than one of latitude
 * everywhere but on the equator, so the same slit measures differently by its bearing: the first
 * angle is read off the sphere, and is widened until the edges, measured on the plane, stand
 * that far apart.
 */
const slitHalfAngle = (
  center: LngLat,
  innerRadiusMeters: number,
  outerRadiusMeters: number,
  bearingStart: number,
): number | null => {
  const widthMeters = SLIT_WIDTH_DEGREES * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS;
  let half = Math.asin(Math.min(1, widthMeters / (2 * innerRadiusMeters))) * RADIANS_TO_DEGREES;

  for (
    let widening = 0;
    widening < SLIT_WIDENINGS_MAX && half <= SLIT_HALF_ANGLE_MAX;
    widening += 1
  ) {
    const [near, far] = [bearingStart + half, bearingStart - half].map(
      (bearing) =>
        [
          offsetPosition(center, innerRadiusMeters, bearing),
          offsetPosition(center, outerRadiusMeters, bearing),
        ] as const,
    );
    if (near === undefined || far === undefined) {
      return null;
    }

    const gap = Math.min(offEdge(near[0], far[0], far[1]), offEdge(far[0], near[0], near[1]));
    if (gap >= SLIT_WIDTH_DEGREES) {
      return half;
    }

    if (gap === 0) {
      return null;
    }

    half *= (SLIT_WIDTH_DEGREES / gap) * 1.01;
  }

  return null;
};

/** sensorRing is a sensor's ring before its closing position ({@link zoneSensorGeometry}). */
const sensorRing = (params: ZoneSensorParams): LngLat[] => {
  const { bearingStart, center, innerRadiusMeters, outerRadiusMeters } = params;
  const arcPoints = params.arcPoints ?? ARC_POINTS_DEFAULT;
  const span = sweepDegrees(bearingStart, params.bearingEnd);
  // Outer arc, start to end, then the inner arc back, so the band closes on itself.
  const band = (from: number, through: number, points: number): LngLat[] =>
    standingApart([
      ...arcOf(center, outerRadiusMeters, from, through, points),
      ...arcOf(center, innerRadiusMeters, from, through, points).reverse(),
    ]);

  if (
    !comesRound(center, outerRadiusMeters, bearingStart, span) &&
    !comesRound(center, innerRadiusMeters, bearingStart, span)
  ) {
    return band(bearingStart, span, arcPoints);
  }

  // The band goes all the way round. It is cut by a slit along its start bearing where its
  // inner circle is wide enough to cut one beside, and is the disc of its outer radius where
  // the inner circle is one place on the map.
  const half = slitHalfAngle(center, innerRadiusMeters, outerRadiusMeters, bearingStart);
  if (half === null) {
    return circleRing({
      center,
      radiusMeters: outerRadiusMeters,
      segments: Math.max(arcPoints, CIRCLE_SEGMENTS_MIN),
    });
  }

  return band(
    bearingStart + half,
    DEGREES_PER_TURN - 2 * half,
    Math.max(arcPoints, CIRCLE_SEGMENTS_MIN + 1),
  );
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
export const zoneCircleGeometry = (params: ZoneCircleParams): Polygon => ({
  coordinates: [closeRing(circleRing(params))],
  type: "Polygon",
});

/**
 * zoneSectorGeometry builds a GeoJSON Polygon pie-slice: the center, an arc of
 * `arcPoints` positions swept from bearingStart to bearingEnd at radiusMeters,
 * and back to the center. The ring is explicitly closed. It is the geometry behind a sector
 * zone: an avalanche-aspect band, a search-bearing or line-of-sight cone.
 *
 * A full-turn sweep (equal bearings, or 0 and 360) is the disc, and answers the ring
 * {@link zoneCircleGeometry} builds, in `arcPoints` edges and never fewer than a circle takes.
 * Built as a slice it would run out to the arc along one radius and back along the same one,
 * a ring that touches itself. A sweep that stops short of the whole turn by less than an outline
 * can hold, its far end within about a meter of the radius it set out along, is the disc too,
 * for the same reason.
 *
 * Arc positions that land on one place are one position of the ring, so a sweep of next to no
 * angle is drawn in fewer positions than `arcPoints`. {@link zoneSectorParamsSchema} refuses a
 * sector too small to enclose an area, and a builder is handed parameters its schema took.
 */
export const zoneSectorGeometry = (params: ZoneSectorParams): Polygon => ({
  coordinates: [closeRing(sectorRing(params))],
  type: "Polygon",
});

/**
 * zoneSensorGeometry builds a GeoJSON Polygon annular sector (a swept-coverage
 * "sensor" footprint): the outer arc swept from bearingStart to bearingEnd at
 * outerRadiusMeters, then the inner arc swept back at innerRadiusMeters, closing
 * the band. The ring is explicitly closed. It is the geometry behind a sensor zone: an
 * antenna, a drone or an observation coverage footprint, the closed-form expression of the
 * swept polygon TerraDrawSensorMode draws interactively.
 *
 * A full-turn sweep (equal bearings, or 0 and 360) answers one ring, cut by a slit along the
 * start bearing: the outer circle, in along one edge of the slit, the inner circle backwards, and
 * out along the other edge. The area inside the inner radius is no part of the zone, and it is
 * not stated as a Polygon of two rings, the inner circle as a hole: a zone's shape is one ring,
 * and the zone editor holds no ring with a hole. The slit has a width, so the ring neither
 * retraces nor touches itself, which the API refuses: its two edges open to either side of the
 * start bearing by the least angle that keeps them about two meters apart at the inner radius,
 * where they are nearest, and the band keeps the rest of its turn. Each circle is drawn in
 * `arcPoints` positions, and in nine at least, the fewest that go round. A sweep that stops
 * short of the whole turn by less than an outline can hold, on either arc, is that ring too.
 *
 * A full turn whose inner circle is too small to cut a slit beside, one under a few meters
 * across, is the disc of the outer radius, the ring {@link zoneCircleGeometry} builds there, as
 * a full-turn sector is: an inner circle that small is one place on the map, and no hole a ring
 * goes round.
 *
 * Arc positions that land on one place are one position of the ring, so a band whose inner
 * radius is next to nothing is drawn as the slice it is. {@link zoneSensorParamsSchema} refuses
 * a sensor too small to enclose an area, and a builder is handed parameters its schema took.
 */
export const zoneSensorGeometry = (params: ZoneSensorParams): Polygon => ({
  coordinates: [closeRing(sensorRing(params))],
  type: "Polygon",
});
