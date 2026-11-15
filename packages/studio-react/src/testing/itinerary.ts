/**
 * The itinerary records a consumer's suite builds a surface's data out of.
 *
 * Published from `@mountaya/studio-react/testing`. Each builder returns the generated wire record
 * in FULL, so a field added to `Itinerary`, `ItinerarySegment` or `ItineraryWaypoint` fails to
 * compile here as it does in a suite's own literal, and a fixture cannot go on describing a
 * record the contract no longer sends.
 */

import type {
  ItinerarySegment,
  ItineraryWaypoint,
  ItineraryWithDetails,
} from "@mountaya/elements/data";
import type { Itinerary } from "@mountaya/studio";

const createdBy = { id: "00000000-0000-0000-0000-000000000001" };
/** The organization every fixture itinerary here belongs to. */
export const FIXTURE_ORGANIZATION_ID = "00000000-0000-0000-0000-0000000000aa";
const ACTIVITY_ID = "00000000-0000-0000-0000-0000000000b1";
const fixtureInstant = new Date("2026-01-01T00:00:00.000Z");

/**
 * altitudeRangeOf reads the highest and the lowest altitude of a line, in meters, with a
 * position that states none read at sea level. A line with no position has neither.
 *
 * A loop, and no spread into `Math.max`: a spread passes each altitude as an argument, and a
 * recorded track holds more positions than a call takes.
 */
const altitudeRangeOf = (
  coordinates: readonly GeoJSON.Position[],
): { readonly max: number | null; readonly min: number | null } => {
  let max: number | null = null;
  let min: number | null = null;
  for (const position of coordinates) {
    const altitude = position[2] ?? 0;
    max = max === null ? altitude : Math.max(max, altitude);
    min = min === null ? altitude : Math.min(min, altitude);
  }

  return { max, min };
};

/** The line a segment built with no `coordinates` draws: two 3D positions near Chamonix. */
const DEFAULT_LINE: readonly GeoJSON.Position[] = [
  [6.86, 45.83, 1035],
  [6.87, 45.84, 1400],
];

/**
 * segmentGeometryOf builds a segment's geometry as the API answers it for `mode`.
 *
 * A directions segment is a GeometryCollection of the routed LineString and the MultiPoint of
 * the vias it was routed through, here the line's first and last positions: the API routes
 * between 2 and 45 vias, so a stored route always names two at least. A linestring segment is
 * the bare LineString, as one whose resampling added no position is kept. The API never answers
 * a collection of one member. A line with no position names no via.
 */
const segmentGeometryOf = (
  mode: ItinerarySegment["mode"],
  coordinates: GeoJSON.Position[],
): GeoJSON.Geometry => {
  const line: GeoJSON.LineString = { coordinates, type: "LineString" };
  if (mode === "linestring") {
    return line;
  }

  const first = coordinates[0];
  const last = coordinates.at(-1);
  const vias: GeoJSON.MultiPoint = {
    coordinates: first === undefined || last === undefined ? [] : [first, last],
    type: "MultiPoint",
  };

  return { geometries: [line, vias], type: "GeometryCollection" };
};

/**
 * makeLineSegment builds a segment with 3D coordinates, so the elevation profile has data to
 * plot, and every member the generated record requires stated. It is a directions segment unless
 * the overrides name another `mode`.
 *
 * Its geometry is the one the API answers for the mode: a directions segment's is a
 * GeometryCollection holding the route LineString and a MultiPoint of the two vias it was routed
 * between, the line's first and last positions; a linestring segment's is the bare LineString.
 *
 * It takes the members a suite overrides by name, as `makeItinerary` does: `id` is required, and
 * `coordinates` is the line the geometry and the altitudes are derived from. `altitude_max` and
 * `altitude_min` are the line's highest and lowest altitude in meters, with a position that
 * states none read at sea level, and both are `null` for a line with no position. A member named
 * among the overrides wins over what is derived, the geometry included.
 *
 * @example
 * ```ts
 * const climb = makeLineSegment({ id: "seg-1", name: "The Climb", position: 0 });
 * const drawn = makeLineSegment({ id: "seg-2", mode: "linestring", position: 1 });
 * ```
 */
export const makeLineSegment = ({
  coordinates = [...DEFAULT_LINE],
  ...overrides
}: Partial<ItinerarySegment> &
  Pick<ItinerarySegment, "id"> & {
    /** The line the segment draws. Defaults to two 3D positions. */
    readonly coordinates?: GeoJSON.Position[] | undefined;
  }): ItinerarySegment => {
  const { max, min } = altitudeRangeOf(coordinates);

  return {
    altitude_max: max,
    altitude_min: min,
    ascent: null,
    color: "#e8590c",
    created_at: fixtureInstant,
    created_by: createdBy,
    descent: null,
    description: null,
    distance: null,
    duration: null,
    geojson: segmentGeometryOf(overrides.mode ?? "directions", coordinates),
    gradient_max: null,
    gradient_min: null,
    group_id: null,
    itinerary_id: "itin-1",
    mode: "directions",
    name: "Segment",
    position: 0,
    revision: 1,
    road_access_info: null,
    slope_info: [],
    speed: null,
    speed_info: [],
    start_at: null,
    steps: [],
    surface_info: [],
    trail_difficulty_info: [],
    way_type_info: [],
    ...overrides,
  };
};

/**
 * makePoiWaypoint builds a point-of-interest waypoint at one coordinate. Its geometry is the
 * bare Point the API answers for a waypoint, never a collection holding one, and every member the
 * generated record requires is stated.
 *
 * It takes the members a suite overrides by name: `id` is required, and `coordinate` is where the
 * point stands. A member named among the overrides wins over what is derived.
 *
 * @example
 * ```ts
 * const refuge = makePoiWaypoint({ coordinate: [6.88, 45.85], icon: "hut", id: "wp-1" });
 * ```
 */
export const makePoiWaypoint = ({
  coordinate = [6.88, 45.85],
  ...overrides
}: Partial<ItineraryWaypoint> &
  Pick<ItineraryWaypoint, "id"> & {
    /** Where the waypoint stands, longitude first. */
    readonly coordinate?: GeoJSON.Position | undefined;
  }): ItineraryWaypoint => ({
  amenities: [],
  color: "#9c36b5",
  contact: null,
  created_at: fixtureInstant,
  created_by: createdBy,
  description: null,
  geojson: { coordinates: coordinate, type: "Point" },
  icon: "map-pin",
  itinerary_id: "itin-1",
  media: null,
  mode: "poi",
  name: "Waypoint",
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
  ...overrides,
});

/**
 * makeItineraryFixture builds a 3-segment / 1-waypoint unpublished draft conforming to
 * ItineraryWithDetails, with 3D LineStrings so the elevation profile renders, and its chain
 * numbered in order. The segment named "The Climb" is the anchor the prompt panel maps onto.
 */
export const makeItineraryFixture = (): ItineraryWithDetails => {
  const segments = [
    makeLineSegment({
      color: "#e8590c",
      coordinates: [
        [6.86, 45.83, 1035],
        [6.87, 45.84, 1400],
        [6.88, 45.85, 1850],
      ],
      id: "seg-a",
      name: "The Climb",
      position: 0,
    }),
    makeLineSegment({
      color: "#2f9e44",
      coordinates: [
        [6.88, 45.85, 1850],
        [6.89, 45.86, 1620],
      ],
      id: "seg-b",
      name: "The Descent",
      position: 1,
    }),
    makeLineSegment({
      color: "#1971c2",
      coordinates: [
        [6.89, 45.86, 1620],
        [6.92, 45.87, 1700],
        [6.95, 45.88, 1500],
      ],
      id: "seg-c",
      name: "The Traverse",
      position: 2,
    }),
  ];

  const waypoints = [
    makePoiWaypoint({
      coordinate: [6.88, 45.85],
      icon: "camping",
      id: "wp-a",
      name: "Mountain Refuge",
    }),
  ];

  return {
    activity_id: ACTIVITY_ID,
    ascent: 1240,
    count: { groups: 0, segments: segments.length, waypoints: waypoints.length },
    created_at: fixtureInstant,
    created_by: createdBy,
    description: "A seeded itinerary used as the studio's data source.",
    distance: 28400,
    groups: [],
    has_unpublished_changes: false,
    id: "itin-1",
    is_private: false,
    is_verified: false,
    name: "Mont Blanc Sampler",
    organization_id: FIXTURE_ORGANIZATION_ID,
    published_at: null,
    revision: 1,
    etag: '"d1"',
    segments,
    status: "draft",
    updated_at: fixtureInstant,
    waypoints,
  };
};

/**
 * itineraryFixture is one {@link makeItineraryFixture} built when the module loads, for a suite
 * that reads the seed and changes nothing of it.
 */
export const itineraryFixture: ItineraryWithDetails = makeItineraryFixture();

/**
 * makeItinerary builds one itinerary as a listing carries it, an unpublished draft of one
 * segment unless the overrides say otherwise, with every member the generated record requires
 * stated.
 *
 * It takes the members a suite overrides by name, as the other builders do: `id` and `name` are
 * required, and a member named among the overrides wins.
 *
 * @example
 * ```ts
 * const listed = makeItinerary({ id: "itin-1", name: "Tour du Mont Blanc", status: "published" });
 * ```
 */
export const makeItinerary = (
  overrides: Partial<Itinerary> & Pick<Itinerary, "id" | "name">,
): Itinerary => ({
  activity_id: ACTIVITY_ID,
  ascent: null,
  count: { groups: 0, segments: 1, waypoints: 0 },
  created_at: fixtureInstant,
  created_by: createdBy,
  description: null,
  distance: null,
  is_private: false,
  is_verified: false,
  organization_id: FIXTURE_ORGANIZATION_ID,
  revision: 1,
  etag: '"d1"',
  // A listed itinerary carries its publication status, so a surface that decides what to
  // offer for a row (the action menu's withdrawal) reads it without a second request. The
  // default is the state a fresh itinerary is in; a test asserting on withdrawal overrides it.
  status: "draft",
  updated_at: fixtureInstant,
  ...overrides,
});
