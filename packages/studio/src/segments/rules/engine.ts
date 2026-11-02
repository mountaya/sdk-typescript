import type { ItinerarySegment, SegmentEditMode } from "@mountaya/elements/data";
import { DIRECTIONS_VIA_MAX, extractVias, segmentLineCoordinates } from "@mountaya/elements/geo";

import type { Activity, ActivityCapabilities, CategoryActivities } from "../../rules/types.js";
import { simplifyToVias } from "./viaSimplify.js";

/**
 * activityForId finds the activity with the given id across the grouped catalog (each category
 * holds its activities as children), so a caller holding only an itinerary's immutable activity_id
 * can read the activity's slug + capabilities. Returns null when the catalog has not loaded or the
 * id is absent from it. It lives here so every surface that resolves an authoring engine from an
 * activity (the editor's segment list, the add control, the agent-facing propose tools) shares one
 * lookup rather than walking the catalog in parallel.
 */
export const activityForId = (
  categories: readonly CategoryActivities[],
  activityId: string,
): Activity | null => {
  for (const category of categories) {
    const activity = category.children.find((child) => child.id === activityId);
    if (activity) {
      return activity;
    }
  }

  return null;
};

/**
 * firstActivityId returns the id of the first activity in the grouped catalog (the first category's
 * first child), or null when the catalog has not resolved or carries no activities. The create form
 * and the import shell both seed a fresh itinerary's activity from this one rule (the first
 * activity in the list) rather than from parallel reaches into `categories[0].children[0]`.
 */
export const firstActivityId = (categories: readonly CategoryActivities[]): string | null =>
  categories[0]?.children[0]?.id ?? null;

/**
 * defaultEngineForActivity picks the authoring engine a new segment of an activity opens in:
 * `directions` when the catalog says the activity can be routed, and `linestring` otherwise.
 *
 * It answers for every input, so it is not the question of whether the activity may be drawn at
 * all: {@link availableEnginesForActivity} answers that, and its list is empty for an activity
 * the catalog gives neither engine. For every other activity this is the first engine of that
 * list. `analysis` is no authoring engine and never enters the choice.
 *
 * @param capabilities The activity's capabilities as the catalog serves them, or `null` or
 * `undefined` while the catalog has not resolved, which answers `linestring` so a person can
 * still draw.
 */
export const defaultEngineForActivity = (
  capabilities: ActivityCapabilities | null | undefined,
): SegmentEditMode => (capabilities?.directions === true ? "directions" : "linestring");

/**
 * availableEnginesForActivity lists the authoring engines a new segment of an activity may open
 * in, in the order an add control offers them: `directions` where the catalog says the activity
 * can be routed, then `linestring` where it says a line may be drawn by hand.
 *
 * Directions come first, so the first entry is what {@link defaultEngineForActivity} answers and
 * a picker's default for an activity that offers both. A surface shows a picker only for a list
 * of two.
 *
 * @param capabilities The activity's capabilities as the catalog serves them, or `null` or
 * `undefined` while the catalog has not resolved.
 * @returns The engines offered. Empty for an activity the catalog gives neither engine: nothing
 * can be drawn for it, and a surface offers no add control. A catalog that has not resolved
 * answers `["linestring"]`, so a person can still draw before it lands.
 */
export const availableEnginesForActivity = (
  capabilities: ActivityCapabilities | null | undefined,
): SegmentEditMode[] => {
  if (capabilities === null || capabilities === undefined) {
    return ["linestring"];
  }

  const engines: SegmentEditMode[] = [];
  if (capabilities.directions === true) {
    engines.push("directions");
  }

  if (capabilities.linestring === true) {
    engines.push("linestring");
  }

  return engines;
};

/**
 * defaultSpeedForActivity reads the activity's default travel speed (km/h) the speed control seeds
 * a segment with when the segment carries no own speed. The figure is the activity's
 * routing-profile default, which the catalog answers on the capabilities so it is stated in one
 * place, the API's, rather than mirrored here. Returns null when the capability set has not
 * resolved yet (the catalog is still loading), so the caller seeds empty until it lands.
 */
export const defaultSpeedForActivity = (
  capabilities: ActivityCapabilities | null | undefined,
): number | null => capabilities?.default_speed ?? null;

/**
 * SegmentEditSeed is the begin-edit seed a directions/linestring engine arms from:
 * the editable [lng, lat] vias the SDK draws draggable handles for, and the boundary
 * vertices pinned to the neighbouring segments. pinnedStart locks vertex 0 to the
 * PREVIOUS segment's end and pinnedEnd locks the last vertex to the NEXT segment's
 * start, so an edit that lands inside the chain meets both neighbours exactly and
 * leaves their geometry untouched. Each is undefined when there is no neighbour on
 * that side: an append has no successor, a head insert has no predecessor, and a
 * from-scratch first segment has neither.
 */
export interface SegmentEditSeed {
  pinnedEnd: [number, number] | undefined;
  pinnedStart: [number, number] | undefined;
  seedVias: [number, number][];
}

/**
 * SEED_COORDINATE_PRECISION bounds a seed ordinate to nine decimal places (~0.1mm at the equator),
 * the coordinate precision the freehand edit engine accepts. A stored segment carries its DEM
 * elevations zipped into a 3D LineString, and reading that geometry back through float64 leaves a
 * flattened [lng, lat] ordinate with more decimal places than that: 6.170024872 arrives as
 * 6.170024872000001. The engine validates a seeded line against this same bound and drops a
 * coordinate that exceeds it, so an unclamped seed never arms the saved line for reshape; clamping
 * every ordinate to the bound keeps the arm honest without moving the vertex a visible amount.
 */
const SEED_COORDINATE_PRECISION = 9;

/**
 * clampSeedOrdinate rounds one ordinate to {@link SEED_COORDINATE_PRECISION}
 * decimal places, the way the edit engine limits an interactively-drawn
 * coordinate, so a seed derived from stored geometry meets the same precision
 * bound the engine holds its own vertices to.
 */
const clampSeedOrdinate = (ordinate: number): number => {
  const factor = 10 ** SEED_COORDINATE_PRECISION;

  return Math.round(ordinate * factor) / factor;
};

/**
 * clampSeedPoint narrows one GeoJSON position to the [lng, lat] tuple a segment edit seeds from,
 * clamping each ordinate to {@link SEED_COORDINATE_PRECISION} decimal places. It is the single
 * place a geometry-derived coordinate becomes an editor seed coordinate:
 * {@link seedFromCoordinates} maps it over a via list, and the chain's previous-segment-end pin
 * (read straight off a stored segment's tail, so it does NOT flow through seedFromCoordinates) runs
 * one coordinate through it. Routing both through this one clamp means a pin and a seed via built
 * from the same stored coordinate land byte-identical. The freehand head-lock guard compares the
 * pin against the first via exactly, so any coordinate handed to a begin-edit must pass through
 * this clamp or a stored line's float64 round-trip (which zips DEM elevations into a 3D LineString
 * and reads back >9 decimal places) leaves the pin unequal to the head and the reshape never arms.
 */
export const clampSeedPoint = (position: readonly number[]): [number, number] => [
  clampSeedOrdinate(position[0] ?? 0),
  clampSeedOrdinate(position[1] ?? 0),
];

/**
 * seedFromCoordinates narrows a GeoJSON Position list (each [lng, lat, …]) to the [lng, lat] tuple
 * seed a segment geometry edit arms from, pinning the start to the head. It is the one shaper the
 * begin-edit seed flows through, so a persisted segment's saved vias, an import draft segment's
 * chosen-candidate geometry, and a suggested itinerary's simplified vias all arm the
 * directions/linestring engines from an identical shape: the seam the editor sidenav and the
 * suggest auto-arm share rather than re-deriving the tuple narrowing in parallel. Each ordinate is
 * clamped through {@link clampSeedPoint} to the precision the edit engine accepts so a stored
 * line's float64 round-trip cannot leave a seed the engine rejects, and the pinned start is read
 * off the clamped head so it stays byte-identical to the first via (the head-lock guard compares
 * the two). An empty list yields an undefined pinned start and no vias.
 *
 * A reshape leaves its end free: the tail is the user's to drag, and the API re-seats the
 * successor's start against wherever it lands. Only an INSERT pins both boundaries, and it builds
 * its seed from the two neighbours rather than from an existing line, so it does not flow through
 * here.
 */
export const seedFromCoordinates = (
  coordinates: readonly (readonly number[])[],
): SegmentEditSeed => {
  const seedVias: [number, number][] = coordinates.map((via) => clampSeedPoint(via));
  const head = seedVias[0];
  const pinnedStart: [number, number] | undefined = head ? [head[0], head[1]] : undefined;

  return { pinnedEnd: undefined, pinnedStart, seedVias };
};

/**
 * seedFromPersistedSegment derives the begin-edit coordinates from a persisted segment and the
 * engine it is being reopened in: the router vias when the segment is routed (the saved
 * MultiPoint), the drawn vias when it is freehand.
 *
 * A freehand segment stores the sparse vias the user drew as a MultiPoint alongside the densified
 * profile LineString (the same MultiPoint-plus-LineString shape a directions segment carries), so
 * the freehand branch prefers those vias too, keeping the reshape handles at the drawn vertices
 * rather than at the hundreds of densified samples. An older freehand segment (or a dense import)
 * carries no MultiPoint, so it falls back to the coordinates of its line, and of every line end to
 * end for a segment drawn as several. The start vertex is pinned to the seed's head, as
 * {@link seedFromCoordinates} does for every reshape.
 *
 * A routed segment stored with no MultiPoint (a segment written by another client, or a routed line
 * imported whole) seeds from its routed line, every line end to end, reduced by
 * {@link simplifyToVias} to at most `DIRECTIONS_VIA_MAX` vias. Every coordinate of a directions
 * seed is a point the route is made to pass through, so the line is never handed over whole, and a
 * seed of no via would reopen the segment with no handle to drag. Saved vias are used as they are
 * stored and never reduced.
 *
 * This is the half of "reopen a segment for editing" that is a RULE rather than a lifecycle, which
 * is why it is here rather than in whatever hook arms the engine: reading the wrong geometry leaf
 * for the mode is silent. The edit opens, and the user's handles are in the wrong places.
 */
export const seedFromPersistedSegment = (
  segment: Pick<ItinerarySegment, "geojson">,
  mode: SegmentEditMode,
): SegmentEditSeed => {
  const vias = extractVias(segment.geojson);
  if (vias.length > 0) {
    return seedFromCoordinates(vias);
  }

  // Every line the segment holds, end to end: a segment drawn as several tracks reopens whole.
  const line = segmentLineCoordinates(segment.geojson);

  return seedFromCoordinates(
    mode === "directions" ? simplifyToVias(line, DIRECTIONS_VIA_MAX) : line,
  );
};
