import type { Geometry, GeometryCollection, LineString } from "geojson";
import * as z from "zod";

import type { DataSchema, RestSchema } from "@mountaya/client";
import type { ItinerarySegment } from "@mountaya/elements/data";
import { extractLines, segmentLineCoordinates } from "@mountaya/elements/geo";
import type { IndexedInfo } from "@mountaya/elements/profile";

import type {
  SurfaceType as DataSurfaceType,
  TrailDifficultyType as DataTrailDifficultyType,
  WayType as DataWayType,
  ElevationSummary,
  GeometryAnalysis,
  RouteAdvisories,
  SlopeInfo,
  SpeedInfo,
  SurfaceInfo,
  TrailDifficultyInfo,
  WayTypeInfo,
} from "../../data/rules/dataTypes.js";
import type { SurfaceType, TrailDifficultyType, WayType } from "../../rules/types.js";

/**
 * LiveSegmentRouteElevation is the per-route elevation summary the live preview carries: the
 * altitude range along the route (meters above sea level), the total elevation gain/loss
 * (meters), and the steepest ascending/descending gradients (degrees). It mirrors
 * `SegmentRouteElevation` of `@mountaya/elements/seams`.
 */
export interface LiveSegmentRouteElevation {
  altitudeMax: number;
  altitudeMin: number;
  ascent: number;
  descent: number;
  gradientMax: number;
  gradientMin: number;
}

/**
 * LiveSegmentRouteAnalysis is the surface/way-type/slope/trail-difficulty/speed
 * analysis the live preview carries. Each list classifies a coordinate-index
 * window within the route's geometry; absent when the router did not compute the
 * analysis. The entry shape matches the persisted ItinerarySegment analysis
 * arrays exactly (snake_case indices, REST-vocabulary value) so the projector
 * copies them straight onto the segment without a second translation.
 *
 * `speedInfo` is the resolved travel speed (km/h) over each stretch: what the
 * segment travels at there, not the flat pace it was asked for. Carrying it live is
 * what lets a drag band the speed cell immediately rather than only after the commit's
 * refetch; it is a plain number like `slopeInfo`, so it needs no vocabulary mapping.
 *
 * Every member of this interface must appear in {@link liveSegmentRouteAnalysisSchema}
 * and in `graphqlAnalysisToEntries`, and `liveSegment.test.ts` pins the set against the
 * wire `GeometryAnalysis` so a band added upstream cannot go unprojected.
 */
export interface LiveSegmentRouteAnalysis {
  slopeInfo: IndexedInfo<number>[];
  speedInfo: IndexedInfo<number>[];
  surfaceInfo: IndexedInfo<SurfaceType>[];
  trailDifficultyInfo: IndexedInfo<TrailDifficultyType>[];
  wayTypeInfo: IndexedInfo<WayType>[];
}

/**
 * surfaceTypes is every surface a persisted segment names the contract declares, each keyed by
 * itself.
 *
 * The `satisfies` clause ties it to the generated `RestSchema.SurfaceType` in both directions: a
 * member the contract adds leaves a missing key, and a key the contract does not declare is an
 * excess property of the literal, so `tsc` fails either way.
 */
const surfaceTypes = {
  unknown: "unknown",
  paved: "paved",
  unpaved: "unpaved",
  asphalt: "asphalt",
  concrete: "concrete",
  cobblestone: "cobblestone",
  metal: "metal",
  wood: "wood",
  "compacted-gravel": "compacted-gravel",
  "fine-gravel": "fine-gravel",
  gravel: "gravel",
  dirt: "dirt",
  ground: "ground",
  ice: "ice",
  "paving-stones": "paving-stones",
  sand: "sand",
  woodchips: "woodchips",
  grass: "grass",
  "grass-paver": "grass-paver",
} as const satisfies { [K in RestSchema.SurfaceType]: K };

/**
 * surfaceTypeSchema is the surface-classification vocabulary an analysis band carries: the
 * REST surface_info enum (lower-case, hyphenated) the persisted ItinerarySegment uses, which
 * the wire conversion already normalized the UPPER_CASE Data-API value to. Pinned to the wire
 * SurfaceType via `satisfies` so the accepted set cannot drift from the persisted enum the panel
 * renders.
 */
export const surfaceTypeSchema = z.enum(surfaceTypes);

/**
 * wayTypes is every way type a persisted segment names the contract declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `RestSchema.WayType` in both directions: a
 * member the contract adds leaves a missing key, and a key the contract does not declare is an
 * excess property of the literal, so `tsc` fails either way.
 */
const wayTypes = {
  unknown: "unknown",
  "state-road": "state-road",
  road: "road",
  street: "street",
  path: "path",
  track: "track",
  cycleway: "cycleway",
  footway: "footway",
  steps: "steps",
  ferry: "ferry",
  construction: "construction",
} as const satisfies { [K in RestSchema.WayType]: K };

/**
 * wayTypeSchema is the way-type-classification vocabulary an analysis band carries: the REST
 * way_type_info enum the persisted segment uses, normalized from the Data-API value by the wire
 * conversion. Pinned to the wire WayType via `satisfies` so the two cannot drift.
 */
export const wayTypeSchema = z.enum(wayTypes);

/**
 * trailDifficultyTypes is every trail difficulty a persisted segment names the contract declares,
 * each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `RestSchema.TrailDifficultyType` in both
 * directions: a member the contract adds leaves a missing key, and a key the contract does not
 * declare is an excess property of the literal, so `tsc` fails either way.
 */
const trailDifficultyTypes = {
  unknown: "unknown",
  hiking: "hiking",
  "mountain-hiking": "mountain-hiking",
  "demanding-mountain-hiking": "demanding-mountain-hiking",
  "alpine-hiking": "alpine-hiking",
  "demanding-alpine-hiking": "demanding-alpine-hiking",
  "difficult-alpine-hiking": "difficult-alpine-hiking",
  "mtb-0": "mtb-0",
  "mtb-1": "mtb-1",
  "mtb-2": "mtb-2",
  "mtb-3": "mtb-3",
  "mtb-4": "mtb-4",
  "mtb-5": "mtb-5",
  "mtb-6": "mtb-6",
} as const satisfies { [K in RestSchema.TrailDifficultyType]: K };

/**
 * trailDifficultyTypeSchema is the trail-difficulty vocabulary an analysis band carries: the
 * REST trail_difficulty_info enum the persisted segment uses, normalized from the Data-API value
 * by the wire conversion. It holds both grading scales: a walking activity is graded on the SAC
 * hiking scale and a cycling one on the mountain-biking scale, and the value names which, so a
 * reader never needs the activity. Pinned to the wire TrailDifficultyType via `satisfies` so the
 * two cannot drift.
 */
export const trailDifficultyTypeSchema = z.enum(trailDifficultyTypes);

/**
 * indexedInfoSchema builds the coordinate-index-ranged analysis-entry schema for
 * a given value type: the inclusive [from_index, to_index] window into the
 * route's coordinates and the classified value. It mirrors the IndexedInfo shape
 * the elevation panel reads, parameterized by the per-kind value schema so one
 * builder serves the surface/way-type (enum) and slope (number) arrays.
 *
 * Published because the same window is parsed at two boundaries (a routed result
 * on its way into a live segment, and an import preview on its way into a draft),
 * and both classify against the enums beside it. A second builder would agree with
 * this one until one of them learned that an index is an integer.
 */
export const indexedInfoSchema = <T extends z.ZodTypeAny>(value: T) =>
  z.object({
    from_index: z.number().int(),
    to_index: z.number().int(),
    value,
  });

/**
 * liveSegmentRouteAnalysisSchema validates the surface/way-type/slope/
 * trail-difficulty analysis a routed result carries once it is converted to the
 * snake_case indices + REST vocabulary the persisted segment uses. It is the
 * wire→session boundary validator the import + suggest drafts share, pinned to
 * LiveSegmentRouteAnalysis via `satisfies` so the validated shape and the
 * projected shape cannot drift.
 */
export const liveSegmentRouteAnalysisSchema = z.object({
  slopeInfo: z.array(indexedInfoSchema(z.number())),
  speedInfo: z.array(indexedInfoSchema(z.number())),
  surfaceInfo: z.array(indexedInfoSchema(surfaceTypeSchema)),
  trailDifficultyInfo: z.array(indexedInfoSchema(trailDifficultyTypeSchema)),
  wayTypeInfo: z.array(indexedInfoSchema(wayTypeSchema)),
}) satisfies z.ZodType<LiveSegmentRouteAnalysis>;

/**
 * liveSegmentRouteElevationSchema validates the per-route elevation summary a
 * routed result carries: the altitude range, total gain/loss, and the steepest
 * ascending/descending gradients. Pinned to LiveSegmentRouteElevation via
 * `satisfies` so the validated shape matches the projected one.
 */
export const liveSegmentRouteElevationSchema = z.object({
  altitudeMax: z.number(),
  altitudeMin: z.number(),
  ascent: z.number(),
  descent: z.number(),
  gradientMax: z.number(),
  gradientMin: z.number(),
}) satisfies z.ZodType<LiveSegmentRouteElevation>;

/**
 * LiveSegmentRoute is the renderer-free shape buildLiveSegment projects onto a segment: the 3D
 * routed line (lng/lat/elevation), the route distance and duration (meters/seconds), and, when
 * the router computed them, the elevation summary, the surface/way-type/slope analysis and the
 * restricted stretches the line follows. It mirrors `SegmentRoute` of `@mountaya/elements/seams`:
 * the directions engine emits a SegmentRoute, and the hook hands it through here as a
 * LiveSegmentRoute to project onto the panel's ItinerarySegment.
 */
export interface LiveSegmentRoute {
  analysis?: LiveSegmentRouteAnalysis | undefined;
  distance: number;
  duration: number;
  elevation?: LiveSegmentRouteElevation | undefined;
  geometry: LineString;
  /**
   * The stretches of the line that follow a way restricting who may pass, in the shape a
   * segment's `road_access_info` takes: an inclusive window into the line's coordinates and the
   * access values tagged on it, in the REST spelling. Undefined when the router reports none.
   */
  roadAccessInfo?: readonly RestSchema.RoadAccessInfo[] | undefined;
}

/**
 * GraphqlRouteShape is the slice of a Data-API routed result the live-route
 * projector reads: the routed line geometry, the distance/duration metrics, and
 * the optional elevation summary + surface/way-type/slope analysis blocks. Both
 * the directions and the suggestions queries return this shape (DirectionsRoute
 * and SuggestionRoute share it), so the projector takes the structural subset
 * rather than either named wire type: the geometry is the GeoJSON scalar a
 * routed result carries, narrowed to a LineString at the single boundary the
 * caller crosses.
 */
export interface GraphqlRouteShape {
  analysis?: GeometryAnalysis | undefined;
  distance: number;
  duration: number;
  elevation?: ElevationSummary | undefined;
  geometry: LineString;
}

/**
 * dataSurfaceTypes is every surface the Data API names the contract declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `DataSchema.SurfaceType` in both directions: a
 * member the contract adds leaves a missing key, and a key the contract does not declare is an
 * excess property of the literal, so `tsc` fails either way.
 */
const dataSurfaceTypes = {
  ASPHALT: "ASPHALT",
  COBBLESTONE: "COBBLESTONE",
  COMPACTED_GRAVEL: "COMPACTED_GRAVEL",
  CONCRETE: "CONCRETE",
  DIRT: "DIRT",
  FINE_GRAVEL: "FINE_GRAVEL",
  GRASS: "GRASS",
  GRASS_PAVER: "GRASS_PAVER",
  GRAVEL: "GRAVEL",
  GROUND: "GROUND",
  ICE: "ICE",
  METAL: "METAL",
  PAVED: "PAVED",
  PAVING_STONES: "PAVING_STONES",
  SAND: "SAND",
  UNKNOWN: "UNKNOWN",
  UNPAVED: "UNPAVED",
  WOOD: "WOOD",
  WOODCHIPS: "WOODCHIPS",
} as const satisfies { [K in DataSchema.SurfaceType]: K };

/**
 * dataSurfaceTypeSchema is the Data-API surface vocabulary (SCREAMING_SNAKE) an analysis band
 * carries before the projection normalizes it: the same classifications as surfaceTypeSchema, in
 * the wire form the GraphQL enum marshals. Pinned to the wire DataSurfaceType via `satisfies` so
 * the accepted set cannot drift from the Data-API enum the converter maps from.
 */
export const dataSurfaceTypeSchema = z.enum(dataSurfaceTypes);

/**
 * dataWayTypes is every way type the Data API names the contract declares, each keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `DataSchema.WayType` in both directions: a
 * member the contract adds leaves a missing key, and a key the contract does not declare is an
 * excess property of the literal, so `tsc` fails either way.
 */
const dataWayTypes = {
  CONSTRUCTION: "CONSTRUCTION",
  CYCLEWAY: "CYCLEWAY",
  FERRY: "FERRY",
  FOOTWAY: "FOOTWAY",
  PATH: "PATH",
  ROAD: "ROAD",
  STATE_ROAD: "STATE_ROAD",
  STEPS: "STEPS",
  STREET: "STREET",
  TRACK: "TRACK",
  UNKNOWN: "UNKNOWN",
} as const satisfies { [K in DataSchema.WayType]: K };

/**
 * dataWayTypeSchema is the Data-API way-type vocabulary (SCREAMING_SNAKE) an
 * analysis band carries before the projection normalizes it. Pinned to the wire
 * DataWayType via `satisfies` so the two cannot drift.
 */
export const dataWayTypeSchema = z.enum(dataWayTypes);

/**
 * dataTrailDifficultyTypes is every trail difficulty the Data API names the contract declares, each
 * keyed by itself.
 *
 * The `satisfies` clause ties it to the generated `DataSchema.TrailDifficultyType` in both
 * directions: a member the contract adds leaves a missing key, and a key the contract does not
 * declare is an excess property of the literal, so `tsc` fails either way.
 */
const dataTrailDifficultyTypes = {
  ALPINE_HIKING: "ALPINE_HIKING",
  DEMANDING_ALPINE_HIKING: "DEMANDING_ALPINE_HIKING",
  DEMANDING_MOUNTAIN_HIKING: "DEMANDING_MOUNTAIN_HIKING",
  DIFFICULT_ALPINE_HIKING: "DIFFICULT_ALPINE_HIKING",
  HIKING: "HIKING",
  MOUNTAIN_HIKING: "MOUNTAIN_HIKING",
  MTB_0: "MTB_0",
  MTB_1: "MTB_1",
  MTB_2: "MTB_2",
  MTB_3: "MTB_3",
  MTB_4: "MTB_4",
  MTB_5: "MTB_5",
  MTB_6: "MTB_6",
  UNKNOWN: "UNKNOWN",
} as const satisfies { [K in DataSchema.TrailDifficultyType]: K };

/**
 * dataTrailDifficultyTypeSchema is the Data-API trail-difficulty vocabulary
 * (SCREAMING_SNAKE) an analysis band carries before the projection normalizes
 * it. Pinned to the wire DataTrailDifficultyType via `satisfies` so the two
 * cannot drift.
 */
export const dataTrailDifficultyTypeSchema = z.enum(dataTrailDifficultyTypes);

/**
 * dataToRestSurface maps each Data-API surface value to the REST surface_info
 * value the persisted segment carries (SCREAMING_SNAKE → lower-case-hyphen). It is
 * an exhaustive Record keyed on the generated DataSurfaceType and valued in the
 * generated SurfaceType, so a member added or dropped on either side fails the type
 * check; a test asserts the runtime bijection over the full generated unions.
 */
const dataToRestSurface: Record<DataSurfaceType, SurfaceType> = {
  ASPHALT: "asphalt",
  COBBLESTONE: "cobblestone",
  COMPACTED_GRAVEL: "compacted-gravel",
  CONCRETE: "concrete",
  DIRT: "dirt",
  FINE_GRAVEL: "fine-gravel",
  GRASS: "grass",
  GRASS_PAVER: "grass-paver",
  GRAVEL: "gravel",
  GROUND: "ground",
  ICE: "ice",
  METAL: "metal",
  PAVED: "paved",
  PAVING_STONES: "paving-stones",
  SAND: "sand",
  UNKNOWN: "unknown",
  UNPAVED: "unpaved",
  WOOD: "wood",
  WOODCHIPS: "woodchips",
};

/**
 * dataToRestWaytype maps each Data-API way-type value to the REST way_type_info
 * value the persisted segment carries. Exhaustive Record keyed on the generated
 * DataWayType and valued in the generated WayType, so a drift on either side
 * fails the type check; a test asserts the runtime bijection.
 */
const dataToRestWaytype: Record<DataWayType, WayType> = {
  CONSTRUCTION: "construction",
  CYCLEWAY: "cycleway",
  FERRY: "ferry",
  FOOTWAY: "footway",
  PATH: "path",
  ROAD: "road",
  STATE_ROAD: "state-road",
  STEPS: "steps",
  STREET: "street",
  TRACK: "track",
  UNKNOWN: "unknown",
};

/**
 * dataToRestTrailDifficulty maps each Data-API trail-difficulty value to the
 * REST trail_difficulty_info value the persisted segment carries. Both grading scales
 * live in the one map because they share one field; they overlap only on
 * UNKNOWN, so a value still names the scale it was graded on. Exhaustive Record
 * keyed on the generated DataTrailDifficultyType and valued in the generated
 * TrailDifficultyType, so a drift on either side fails the type check; a test
 * asserts the runtime bijection.
 */
const dataToRestTrailDifficulty: Record<DataTrailDifficultyType, TrailDifficultyType> = {
  ALPINE_HIKING: "alpine-hiking",
  DEMANDING_ALPINE_HIKING: "demanding-alpine-hiking",
  DEMANDING_MOUNTAIN_HIKING: "demanding-mountain-hiking",
  DIFFICULT_ALPINE_HIKING: "difficult-alpine-hiking",
  HIKING: "hiking",
  MOUNTAIN_HIKING: "mountain-hiking",
  MTB_0: "mtb-0",
  MTB_1: "mtb-1",
  MTB_2: "mtb-2",
  MTB_3: "mtb-3",
  MTB_4: "mtb-4",
  MTB_5: "mtb-5",
  MTB_6: "mtb-6",
  UNKNOWN: "unknown",
};

/**
 * toRestSurface maps a Data-API surface value to the REST surface_info value the
 * persisted segment carries, so the routed analysis reads identically to the panel's
 * stored render path. The input is the generated Data-API enum, so the lookup is
 * total and needs no cast.
 */
export const toRestSurface = (value: DataSurfaceType): SurfaceType => dataToRestSurface[value];

/**
 * toRestWayType maps a Data-API way-type value to the REST way_type_info value the
 * persisted segment carries. Total over the generated enum, so no cast.
 */
export const toRestWayType = (value: DataWayType): WayType => dataToRestWaytype[value];

/**
 * toRestTrailDifficulty maps a Data-API trail-difficulty value to the REST
 * trail_difficulty_info value the persisted segment carries. Total over the generated
 * enum, so no cast.
 */
export const toRestTrailDifficulty = (value: DataTrailDifficultyType): TrailDifficultyType =>
  dataToRestTrailDifficulty[value];

/**
 * dataToRestRoadAccess maps each Data-API access restriction to the REST `road_access_info`
 * value a persisted segment carries (SCREAMING → lower case). An exhaustive Record keyed on the
 * generated Data-API enum and valued in the generated REST one, so a member added or dropped on
 * either side fails the type check.
 */
const dataToRestRoadAccess: Record<
  DataSchema.RoadAccessRestrictionType,
  RestSchema.RoadAccessRestrictionType
> = {
  AGRICULTURAL: "agricultural",
  CUSTOMERS: "customers",
  DELIVERY: "delivery",
  DESTINATION: "destination",
  FORESTRY: "forestry",
  NO: "no",
  PERMISSIVE: "permissive",
  PERMIT: "permit",
  PRIVATE: "private",
  RESTRICTED: "restricted",
  SERVICE: "service",
  UNKNOWN: "unknown",
};

/**
 * graphqlRoadAccessToInfo projects the stretches a Data-API advisory block reports over a
 * restricted way onto the `road_access_info` shape a persisted segment carries: snake_case
 * indexes, and every access value in the REST spelling. Every stretch is carried, the permissive,
 * agricultural and forestry ones included, as the persisted segment carries them: what a stretch
 * is shown as is decided where it is shown, by `roadAccessKindOf` of `@mountaya/elements/data`.
 *
 * @param advisories - The advisory block of a routed or analysed line.
 * @returns The stretches, in the order the block lists them.
 */
export const graphqlRoadAccessToInfo = (advisories: RouteAdvisories): RestSchema.RoadAccessInfo[] =>
  advisories.roadAccessInfo.map((info) => ({
    from_index: info.fromIndex,
    to_index: info.toIndex,
    values: info.values.map((value) => dataToRestRoadAccess[value]),
  }));

/**
 * toAnalysisEntries maps a list of Data-API indexed-info entries into the
 * coordinate-index-ranged shape the segment analysis arrays carry: snake_case
 * indices and a (string-)enum value normalized to the REST vocabulary. The
 * generic `convert` callback narrows the value type per analysis kind so a slope
 * entry stays a number while surface/way-type entries land in their REST enum.
 */
const toAnalysisEntries = <
  Source extends { fromIndex: number; toIndex: number; value: unknown },
  Target,
>(
  entries: Source[],
  convert: (value: Source["value"]) => Target,
): IndexedInfo<Target>[] =>
  entries.map((entry) => ({
    from_index: entry.fromIndex,
    to_index: entry.toIndex,
    value: convert(entry.value),
  }));

/**
 * graphqlElevationToSummary projects a Data-API elevation summary onto the renderer-free
 * LiveSegmentRouteElevation the projector overlays, flattening the altitude/gradient ranges into
 * the flat min/max fields the persisted segment carries.
 */
export const graphqlElevationToSummary = (
  elevation: ElevationSummary,
): LiveSegmentRouteElevation => ({
  altitudeMax: elevation.altitude.max,
  altitudeMin: elevation.altitude.min,
  ascent: elevation.ascent,
  descent: elevation.descent,
  gradientMax: elevation.gradient.max,
  gradientMin: elevation.gradient.min,
});

/**
 * graphqlAnalysisToEntries projects a Data-API analysis block onto the
 * LiveSegmentRouteAnalysis the projector overlays: it renames each entry's
 * indices to the snake_case the persisted arrays use and normalizes the
 * surface/way-type/trail-difficulty values to the REST vocabulary, leaving the
 * slope angle and the resolved speed the raw numbers they already are. It is the
 * single converter both the directions/suggestions route path and the freehand-line analysis
 * path reuse, so the routed analysis always reads identically to the panel's stored render
 * path.
 */
export const graphqlAnalysisToEntries = (analysis: GeometryAnalysis): LiveSegmentRouteAnalysis => ({
  slopeInfo: toAnalysisEntries<SlopeInfo, number>(analysis.slopeInfo, (value) => value),
  speedInfo: toAnalysisEntries<SpeedInfo, number>(analysis.speedInfo, (value) => value),
  surfaceInfo: toAnalysisEntries<SurfaceInfo, SurfaceType>(analysis.surfaceInfo, toRestSurface),
  trailDifficultyInfo: toAnalysisEntries<TrailDifficultyInfo, TrailDifficultyType>(
    analysis.trailDifficultyInfo,
    toRestTrailDifficulty,
  ),
  wayTypeInfo: toAnalysisEntries<WayTypeInfo, WayType>(analysis.wayTypeInfo, toRestWayType),
});

/**
 * routeLineOf reads the geometry a Data API route answers as the one line it is.
 *
 * The wire types a route's geometry as any GeoJSON geometry. A route is a `LineString`, which is
 * handed back as it is. Any other geometry has the lines {@link extractLines} finds laid end to
 * end, as every reader of a segment's geometry walks them, and one that holds no line reads as a
 * line with no coordinates.
 *
 * @param geometry - The route's geometry, as the Data API answers it.
 * @returns The route's line.
 */
export const routeLineOf = (geometry: Geometry): LineString => {
  const lines = extractLines(geometry);
  const [only] = lines;
  if (lines.length === 1 && only !== undefined) {
    return only;
  }

  return { coordinates: segmentLineCoordinates(geometry), type: "LineString" };
};

/**
 * graphqlRouteToLiveRoute projects a Data-API routed result (a directions or a suggestion route)
 * into the renderer-free LiveSegmentRoute buildLiveSegment overlays.
 *
 * It carries the routed line + metrics and, when the router computed them, the elevation
 * summary and the surface/way-type/slope/trail-difficulty analysis, normalized to the snake_case
 * indices + REST-vocabulary values the persisted segment carries so the projection lands without
 * a second translation. The elevation/analysis blocks stay optional: a 2D-only response leaves
 * them undefined, which buildLiveSegment renders as the base segment's own values. The restricted
 * stretches ride the analysis block's advisories, so a route with no analysis carries none. It is
 * the shared wire→live-route conversion the segment editor's directions routing and the suggest
 * start-from both reuse, so the two cannot drift.
 */
export const graphqlRouteToLiveRoute = (itinerary: GraphqlRouteShape): LiveSegmentRoute => ({
  analysis: itinerary.analysis ? graphqlAnalysisToEntries(itinerary.analysis) : undefined,
  distance: itinerary.distance,
  duration: itinerary.duration,
  elevation: itinerary.elevation ? graphqlElevationToSummary(itinerary.elevation) : undefined,
  geometry: itinerary.geometry,
  roadAccessInfo: itinerary.analysis
    ? graphqlRoadAccessToInfo(itinerary.analysis.advisories)
    : undefined,
});

/**
 * overlayRouteAnalysis overlays a route's elevation summary + surface/way-type/
 * slope/trail-difficulty/speed analysis and its restricted stretches onto a base segment, the
 * field-by-field projection buildLiveSegment and the suggestion-candidate view share. A missing
 * elevation block keeps the base values (the persisted summary survives a 2D-only routed
 * response); a missing analysis block keeps the base analysis bands. Missing stretches read as
 * not analysed (`road_access_info: null`): a stretch is a window of indexes into one line, so the
 * base's own would point into a geometry the route has replaced. It does NOT
 * touch the geometry or the distance/duration metrics: those vary by caller (a
 * live edit overlays the routed line, the candidate view keeps the candidate
 * geometry), so each caller spreads the result and sets them itself.
 */
export const overlayRouteAnalysis = (
  base: ItinerarySegment,
  itinerary: {
    analysis?: LiveSegmentRouteAnalysis | undefined;
    elevation?: LiveSegmentRouteElevation | undefined;
    roadAccessInfo?: readonly RestSchema.RoadAccessInfo[] | undefined;
  },
): ItinerarySegment => ({
  ...base,
  altitude_max: itinerary.elevation?.altitudeMax ?? base.altitude_max,
  altitude_min: itinerary.elevation?.altitudeMin ?? base.altitude_min,
  ascent: itinerary.elevation?.ascent ?? base.ascent,
  descent: itinerary.elevation?.descent ?? base.descent,
  gradient_max: itinerary.elevation?.gradientMax ?? base.gradient_max,
  gradient_min: itinerary.elevation?.gradientMin ?? base.gradient_min,
  road_access_info: itinerary.roadAccessInfo ? [...itinerary.roadAccessInfo] : null,
  slope_info: itinerary.analysis?.slopeInfo ?? base.slope_info,
  speed_info: itinerary.analysis?.speedInfo ?? base.speed_info,
  surface_info: itinerary.analysis?.surfaceInfo ?? base.surface_info,
  trail_difficulty_info: itinerary.analysis?.trailDifficultyInfo ?? base.trail_difficulty_info,
  way_type_info: itinerary.analysis?.wayTypeInfo ?? base.way_type_info,
});

/**
 * buildLiveSegment projects a freshly-routed response onto the ItinerarySegment shape the
 * elevation panel renders.
 *
 * It keeps the segment's identity (id, name, color, mode) and overlays the routed metrics
 * (distance, ascent/descent, altitude extremes, gradient extremes), the analysis bands
 * (surface/way-type/slope), and the routed geometry, wrapped in a collection of that one line.
 * That is no shape the API answers, which never sends a collection of one member, and nothing
 * sends it: the panel's geometry helpers flatten a collection and a bare geometry alike. A
 * missing elevation block keeps the base values (the persisted summary survives a 2D-only routed
 * response); a missing analysis block keeps the base analysis bands.
 *
 * The result is a live preview, not a persist source: the authoritative commit-time analysis
 * still rides the whole-itinerary refetch on commit, so this projection only lives on
 * `editSession.liveSegment` while the edit is open.
 */
export const buildLiveSegment = (
  base: ItinerarySegment,
  itinerary: LiveSegmentRoute,
): ItinerarySegment => {
  const geojson: GeometryCollection = {
    geometries: [itinerary.geometry],
    type: "GeometryCollection",
  };

  // Overlay the analysis + elevation through the shared field projection, then
  // set the geometry + the routed distance/duration on top: the live edit
  // replaces the segment's line with the freshly-routed one.
  return {
    ...overlayRouteAnalysis(base, itinerary),
    distance: itinerary.distance,
    duration: itinerary.duration,
    geojson,
  };
};

/**
 * substituteLiveSegment overlays the in-flight live segment onto a persisted segment chain so
 * every consumer (the segment list rows, the header totals, the elevation chart) reads the same
 * live-edit metrics from one shape.
 *
 * It returns `segments` unchanged when `live` is null (no edit open). Otherwise it replaces the
 * entry whose id matches `live` (an edit of an existing segment, whose distance/ascent then
 * track the latest routed response), or places `live` among the persisted entries when no entry
 * matches, which is the create case where no persisted entry exists yet. The result is a live
 * preview, not a persist source: the authoritative metrics still ride the whole-itinerary
 * refetch on commit, so the substitution only lives while the edit session carries a
 * liveSegment.
 *
 * `insertAnchor` is where an unmatched live segment lands: the id of the segment
 * it will follow once committed, or null for a head insert. It is what makes a
 * segment being INSERTED render in the gap it is destined for rather than at the
 * tail: the draft carries a client-minted id that matches nothing in the chain,
 * so without the anchor the only honest answer is "somewhere", and the row would
 * jump position on save. Omit it (undefined) for an append, which is the tail by
 * definition; an anchor naming a segment that is not in the chain falls back to
 * the tail rather than guessing.
 */
export const substituteLiveSegment = (
  segments: ItinerarySegment[],
  live: ItinerarySegment | null,
  insertAnchor?: string | null,
): ItinerarySegment[] => {
  if (!live) {
    return segments;
  }

  if (segments.some((segment) => segment.id === live.id)) {
    return segments.map((segment) => (segment.id === live.id ? live : segment));
  }

  if (insertAnchor === undefined) {
    return [...segments, live];
  }

  // A null anchor is the head insert: nothing precedes the new segment, so it
  // opens the chain.
  const anchorIndex = insertAnchor === null ? -1 : segments.findIndex((s) => s.id === insertAnchor);
  if (insertAnchor !== null && anchorIndex === -1) {
    return [...segments, live];
  }

  return [...segments.slice(0, anchorIndex + 1), live, ...segments.slice(anchorIndex + 1)];
};
