import type { Position } from "geojson";
import { type GeoJSONStoreFeatures, ValidateNotSelfIntersecting } from "terra-draw";

import { LATITUDE_LIMIT } from "../../geo/rules/longitude.js";
import { DEGREES_TO_RADIANS, RADIANS_TO_DEGREES } from "../../units/rules/conversions.js";

/**
 * This module decides which gestures of a zone edit are refused because the outline they leave
 * would cross itself. A zone's outline may not cross itself, and the API refuses one that does
 * when it is saved, so the zone engine hands TerraDraw these verdicts as the `validation` of its
 * draw mode and of its select mode, and a gesture that would make the outline cross is refused
 * where it is made: the corner is not placed, the trace does not advance, the outline does not
 * close, the corner is not removed.
 *
 * The judge is TerraDraw's own, {@link ValidateNotSelfIntersecting}, asked twice: of the outline
 * as it is stored, in degrees of longitude and latitude, and of the outline as the map draws it,
 * in Web Mercator. A straight edge between two positions is one line in each, and the two part
 * the further the edge runs north or south, so an outline can cross itself in one and not in the
 * other. The API refuses an outline that crosses itself in either, and so does the editor. The
 * judge reads two edges that share an end as not crossing, and it does not see two edges that lie
 * along each other, which the API refuses too.
 *
 * Nothing here is published, as nothing of `./terraDrawShared.ts` is.
 */

/**
 * OUTLINE_POSITIONS_JUDGED_MAX is the most positions an outline holds for a gesture on it to be
 * judged. {@link ValidateNotSelfIntersecting} compares every edge with every other, so its cost
 * grows with the square of the positions: about 13 ms at this bound for each of the two ways an
 * outline is read, and above two seconds at the ten thousand positions a zone may hold. An outline past the bound is one no hand drew, a
 * boundary or a computed area opened for a reshape: a gesture on it is admitted unjudged, and
 * the API answers for the outline when it is saved.
 */
export const OUTLINE_POSITIONS_JUDGED_MAX = 1000;

/**
 * OutlineUpdate is what a gesture is to the shape when TerraDraw asks for a verdict, in the
 * library's own words: a `provisional` frame under the pointer, a `commit` of one step, or the
 * `finish` of the shape.
 */
type OutlineUpdate = "commit" | "finish" | "provisional";

/** OutlineVerdict is what a validation answers TerraDraw: whether the shape stands, and why not. */
interface OutlineVerdict {
  readonly reason?: string | undefined;
  readonly valid: boolean;
}

/**
 * ZoneOutlineValidation is a `validation` as TerraDraw takes one on a mode, read for the one
 * member of its context these verdicts depend on.
 */
export type ZoneOutlineValidation = (
  feature: GeoJSONStoreFeatures,
  context: { readonly updateType: string },
) => OutlineVerdict;

/**
 * ZoneOutlineValidations are the two validations a zone edit hands TerraDraw: `draw` for the mode
 * the outline is drawn in, and `reshape` for the select mode a drawn outline is reshaped in.
 */
export interface ZoneOutlineValidations {
  readonly draw: ZoneOutlineValidation;
  readonly reshape: ZoneOutlineValidation;
}

const admitted: OutlineVerdict = { valid: true };

/** ringOf is the outer ring of a feature that is a polygon, or null for any other shape. */
const ringOf = (feature: GeoJSONStoreFeatures): Position[] | null =>
  feature.geometry.type === "Polygon" ? (feature.geometry.coordinates[0] ?? null) : null;

/** Shape is what is judged: a closed ring, or the path a draw has laid so far. */
type Shape = { readonly kind: "path" | "ring"; readonly positions: Position[] };

/** judged asks TerraDraw whether a shape, written in one plane, crosses itself. */
const judged = ({ kind, positions }: Shape): OutlineVerdict =>
  ValidateNotSelfIntersecting({
    geometry:
      kind === "ring"
        ? { coordinates: [positions], type: "Polygon" }
        : { coordinates: positions, type: "LineString" },
    properties: {},
    type: "Feature",
  });

/**
 * drawnOnTheMap writes a shape as the map draws it, each latitude as its Web Mercator ordinate
 * in degrees, or answers null for a shape that holds a pole, which the projection sends to
 * infinity and no map draws. A longitude is the same in both, so a shape written in an edit's
 * frame is drawn in that frame.
 */
const drawnOnTheMap = ({ kind, positions }: Shape): Shape | null => {
  const projected: Position[] = [];
  for (const [longitude = Number.NaN, latitude = Number.NaN] of positions) {
    if (Math.abs(latitude) >= LATITUDE_LIMIT) {
      return null;
    }

    // The Mercator northing in the form that reads the latitude's sine, as the badge placement
    // writes it: `ln((1 + sin φ) / (1 - sin φ)) / 2`, here in degrees.
    const sine = Math.sin(latitude * DEGREES_TO_RADIANS);
    projected.push([longitude, (Math.log((1 + sine) / (1 - sine)) / 2) * RADIANS_TO_DEGREES]);
  }

  return { kind, positions: projected };
};

/**
 * onTheMap judges a shape as the map draws it, and admits one the map draws no part of
 * ({@link drawnOnTheMap}).
 */
const onTheMap = (shape: Shape): OutlineVerdict => {
  const drawn = drawnOnTheMap(shape);

  return drawn === null ? admitted : judged(drawn);
};

/**
 * crossingOf judges a shape as it is stored and as the map draws it, and refuses it where it
 * crosses itself in either. The stored reading is asked first, so its refusal is the one given
 * where both refuse.
 */
const crossingOf = (shape: Shape): OutlineVerdict => {
  const stored = judged(shape);

  return stored.valid ? onTheMap(shape) : stored;
};

/**
 * drawnOutlineVerdict judges one update of an outline while it is drawn, a polygon placed corner
 * by corner or an area traced freehand.
 *
 * The ring a draw holds ends on the edge back to its first position, and until the outline is
 * finished that edge is the library's, replaced by the next corner. So a `provisional` frame and
 * a `commit` are judged on the path alone, the ring without its last position: a corner or a
 * traced point whose own edge crosses the path is refused, since no later corner can undo that
 * crossing, and one whose closing edge would cross is admitted, since the corners after it lead
 * the outline round. A `finish` is judged whole, its closing edge with it.
 *
 * A shape that is no polygon, and an outline past {@link OUTLINE_POSITIONS_JUDGED_MAX}, are
 * admitted unjudged.
 */
export const drawnOutlineVerdict = (
  feature: GeoJSONStoreFeatures,
  updateType: string,
): OutlineVerdict => {
  const ring = ringOf(feature);
  if (ring === null || ring.length > OUTLINE_POSITIONS_JUDGED_MAX) {
    return admitted;
  }

  if (updateType === ("finish" satisfies OutlineUpdate)) {
    return crossingOf({ kind: "ring", positions: ring });
  }

  return crossingOf({ kind: "path", positions: ring.slice(0, -1) });
};

/**
 * reshapedOutlineVerdict judges one update of a drawn outline in the select mode, against the
 * ring that stands.
 *
 * Two updates are judged, each refused when it leaves an outline that crosses itself where the
 * standing one does not:
 *
 * - a `commit` that removes a position, judged as the outline is stored and as the map draws it;
 * - a `provisional` frame of a drag, judged as the map draws it. The select mode refuses a corner
 *   dragged across the outline in degrees itself, and a drag of the whole shape crosses nothing
 *   in degrees, but a shape moved north or south is drawn anew on the map.
 *
 * Everything else is admitted:
 *
 * - a `commit` that removes no position adds a corner at the middle of an edge. It moves nothing,
 *   and the select mode throws from its click handler when one is refused;
 * - an update of an outline that already crosses itself, one saved before the API refused such
 *   an outline, is a step of its repair, whether or not the outline it leaves still crosses;
 * - an outline past {@link OUTLINE_POSITIONS_JUDGED_MAX}, and an edit that holds no outline yet.
 *
 * @param feature The outline as the update would leave it.
 * @param standing The outer ring the edit holds now, or null while it holds none.
 */
export const reshapedOutlineVerdict = (
  feature: GeoJSONStoreFeatures,
  standing: Position[] | null,
  updateType: string,
): OutlineVerdict => {
  const ring = ringOf(feature);
  if (ring === null || standing === null || ring.length > OUTLINE_POSITIONS_JUDGED_MAX) {
    return admitted;
  }

  // The judge a drag's frame is held to, and a removal's: the map's alone for a frame, both for
  // a removal. Any other update is admitted unjudged.
  const judge =
    updateType === ("provisional" satisfies OutlineUpdate)
      ? onTheMap
      : updateType === ("commit" satisfies OutlineUpdate) && ring.length < standing.length
        ? crossingOf
        : null;
  if (judge === null) {
    return admitted;
  }

  // The standing outline is judged only once the update is refused, which a drag's every frame
  // would otherwise pay for.
  const verdict = judge({ kind: "ring", positions: ring });
  if (verdict.valid || !judge({ kind: "ring", positions: standing }).valid) {
    return admitted;
  }

  return verdict;
};
