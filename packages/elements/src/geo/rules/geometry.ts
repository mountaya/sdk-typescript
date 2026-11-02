/**
 * GeoJSON helpers for the shapes the Mountaya API sends.
 *
 * The API sends an itinerary's geometry in one of two shapes, and never as a collection of one
 * member: a waypoint is a bare `Point`, a linestring segment is a bare `LineString` (or a
 * `GeometryCollection` of that line and a `MultiPoint` of the vertices drawn, where resampling
 * added positions between them), and a directions segment is a `GeometryCollection` of the
 * routed `LineString` and a `MultiPoint` of the vias it was routed through. Every reader here
 * flattens first, so a bare geometry and a collection holding it read alike: a caller asks for
 * the leaf it wants and never branches on the shape.
 *
 * All of it is pure. Nothing here touches a renderer, so it runs in a worker, on a server,
 * or beside a map.
 */

import type { Geometry, GeometryCollection, LineString, Point, Polygon, Position } from "geojson";

import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import { LONGITUDE_LIMIT } from "./longitude.js";
import type { BoundingBox } from "./types.js";

/** LeafGeometry is any GeoJSON geometry other than a GeometryCollection. */
type LeafGeometry = Exclude<Geometry, GeometryCollection>;

/**
 * CoordinateTree is what a leaf geometry's `coordinates` holds: a number, or a list of trees to
 * any depth, which is a position, a line, a ring or a list of either.
 */
type CoordinateTree = number | readonly CoordinateTree[];

/** isCoordinateList reports whether a coordinate tree is a list rather than a single number. */
const isCoordinateList = (tree: CoordinateTree | undefined): tree is readonly CoordinateTree[] =>
  Array.isArray(tree);

/**
 * flattenGeometries expands a geometry into its leaf geometries, unwrapping a
 * `GeometryCollection` of any nesting depth.
 *
 * A leaf geometry returns as a single-element list; a null or empty input returns an empty
 * list. This is the first call in almost any read of Mountaya geometry: inspecting
 * `geometry.type` without it sees `"GeometryCollection"` and nothing else.
 */
export const flattenGeometries = (geometry: Geometry | null | undefined): LeafGeometry[] => {
  if (!geometry) {
    return [];
  }

  if (geometry.type === "GeometryCollection") {
    const leaves: LeafGeometry[] = [];
    for (const child of geometry.geometries) {
      leaves.push(...flattenGeometries(child));
    }

    return leaves;
  }

  return [geometry];
};

/**
 * buildGeometryCollection wraps leaf geometries into the single-level `GeometryCollection` the
 * Mountaya API's wire contract uses.
 *
 * The inverse of {@link flattenGeometries}: build on save, flatten on load. The leaves are
 * placed directly because the input is already flat, so a round trip through
 * `flattenGeometries` returns them unchanged.
 *
 * @param leaves The leaves, in the order the collection holds them. The list is read and not
 * kept, so one held `readonly` is taken as it is.
 * @returns A collection over a list of its own, holding the caller's own leaves: a leaf added to
 * the caller's list afterwards is no part of it.
 */
export const buildGeometryCollection = (leaves: readonly LeafGeometry[]): GeometryCollection => ({
  geometries: [...leaves],
  type: "GeometryCollection",
});

/**
 * extractLineStrings returns every leaf `LineString` of a geometry.
 *
 * A bare `LineString`, a linestring segment as the API sends it, yields itself. A directions
 * segment yields its single routed line: the `MultiPoint` of vias beside it is not a
 * `LineString` and is dropped, which is usually what a caller drawing the itinerary wants. Use
 * {@link extractVias} for the other half.
 */
export const extractLineStrings = (geometry: Geometry | null | undefined): LineString[] => {
  const lines: LineString[] = [];
  for (const leaf of flattenGeometries(geometry)) {
    if (leaf.type === "LineString") {
      lines.push(leaf);
    }
  }

  return lines;
};

/**
 * extractLines returns every line a geometry holds as a `LineString`, in the order written.
 *
 * Each `LineString` leaf comes back as it is, and each line of a `MultiLineString` leaf as a
 * `LineString` over that line's own coordinates, at any depth of a `GeometryCollection`. Nothing
 * is copied, so a reader that memoizes on a line or on its coordinates keeps the identity it
 * had. A leaf that is no line (a directions segment's `MultiPoint` of vias, a waypoint's
 * `Point`) is left out.
 *
 * Every reader of a segment's geometry walks these lines: the flight's route, the profile's
 * points and bands, a collapsed group and a corridor. {@link extractLineStrings} answers the
 * narrower question of which leaves are `LineString` features, and reads a segment drawn as
 * tracks, the `MultiLineString` most GPX converters write, as one with no line.
 *
 * @param geometry The geometry, or nothing.
 * @returns The lines in document order, empty for a geometry that holds none.
 */
export const extractLines = (geometry: Geometry | null | undefined): LineString[] => {
  const lines: LineString[] = [];
  for (const leaf of flattenGeometries(geometry)) {
    if (leaf.type === "LineString") {
      lines.push(leaf);
    } else if (leaf.type === "MultiLineString") {
      for (const coordinates of leaf.coordinates) {
        lines.push({ coordinates, type: "LineString" });
      }
    }
  }

  return lines;
};

/**
 * extractPoint returns the first leaf `Point` of a geometry, or null when it carries none.
 *
 * A waypoint arrives as a bare `Point`, which is the case this exists for; a collection holding
 * one reads the same.
 */
export const extractPoint = (geometry: Geometry | null | undefined): Point | null => {
  for (const leaf of flattenGeometries(geometry)) {
    if (leaf.type === "Point") {
      return leaf;
    }
  }

  return null;
};

/**
 * extractVias returns the via coordinates of a directions segment: the points the router was
 * asked to route through, stored as the segment's `MultiPoint` leaf.
 *
 * This is what seeds a draggable-waypoint editor from saved geometry: the routed line says where
 * the itinerary went, and only the vias say what was asked for.
 *
 * @param geometry The segment's geometry, or nothing.
 * @returns The vias in a list of its own, so a via pushed onto it or taken off it leaves the
 * segment as it was. Each position is the segment's own. Empty for a geometry carrying no
 * `MultiPoint`: a freehand linestring, a waypoint.
 */
export const extractVias = (geometry: Geometry | null | undefined): Position[] => {
  for (const leaf of flattenGeometries(geometry)) {
    if (leaf.type === "MultiPoint") {
      return [...leaf.coordinates];
    }
  }

  return [];
};

/**
 * geometriesEqual reports whether two geometries are structurally identical (the same
 * `type` and a deep-equal coordinate tree), treating two nulls as equal and a
 * null-versus-present pair as unequal.
 *
 * The comparison is a structural walk rather than a reference check on purpose. Geometry
 * handed to a renderer is typically rebuilt each frame or each render, so identity never
 * holds even when the shape has not moved, and a reference check would report every
 * unchanged shape as changed.
 */
export const geometriesEqual = (
  a: Geometry | null | undefined,
  b: Geometry | null | undefined,
): boolean => {
  if (!a || !b) {
    return !a && !b;
  }

  if (a.type === "GeometryCollection" || b.type === "GeometryCollection") {
    return (
      a.type === "GeometryCollection" &&
      b.type === "GeometryCollection" &&
      a.geometries.length === b.geometries.length &&
      a.geometries.every((child, index) => geometriesEqual(child, b.geometries[index]))
    );
  }

  return a.type === b.type && coordinatesEqual(a.coordinates, b.coordinates);
};

/**
 * coordinatesEqual deep-compares two GeoJSON coordinate trees (a number, or an
 * arbitrarily nested array of numbers) by value then length and element-wise. The
 * recursive core geometriesEqual walks coordinates with.
 */
const coordinatesEqual = (
  a: CoordinateTree | undefined,
  b: CoordinateTree | undefined,
): boolean => {
  if (isCoordinateList(a) && isCoordinateList(b)) {
    if (a.length !== b.length) {
      return false;
    }

    return a.every((child, index) => coordinatesEqual(child, b[index]));
  }

  return a === b;
};

/**
 * boundsOf computes a bounding box covering every position of the given geometries,
 * flattening any `GeometryCollection` nesting so a directions segment contributes its itinerary
 * line and its vias alike. Returns null when there is nothing to bound.
 *
 * Longitude is read in two frames, as written and across the antimeridian, and the box is the
 * narrower of the two, which is not always the narrowest arc covering the set. A set whose
 * positions straddle the antimeridian (an itinerary on either side of 180 degrees, or a shape cut
 * in two there, as the GeoJSON specification asks) is framed the short way round, with `east`
 * above 180: `[179.5, s, 180.5, n]` rather than the 359-degree box the same longitudes span as
 * written. Every other set keeps its longitudes as written: a box only reads across the
 * antimeridian when the set as written spans more than half the world and that reading is
 * narrower. Positions alone cannot tell such a set from a shape drawn wider than half the world
 * across the prime meridian, which therefore reads the narrow way too. The exception is a set
 * whose every position lies on the antimeridian, written as both 180 and -180 as the whole-world
 * rectangle is: across it, the box would be one meridian wide, so it keeps its written width.
 *
 * The box is the one MapLibre's own `fitBounds` takes, and MapLibre frames a box whose `east`
 * runs past 180 across the line. `MountayaMap.fitBounds`, and a drawing's `fit` through it,
 * keep that form, so through the façade a set straddling the line is framed across it too.
 *
 * A position missing a coordinate, or holding a non-finite one, bounds nothing: read as zero,
 * it would stretch the box to the equator or the prime meridian, and a NaN would make the whole
 * box NaN. The elevation, where there is one, is ignored.
 */
export const boundsOf = (geometries: readonly Geometry[]): BoundingBox | null => {
  let south = Number.POSITIVE_INFINITY;
  let north = Number.NEGATIVE_INFINITY;
  // Longitude in two frames at once: as written, and with the western hemisphere turned a full
  // circle east, where a set straddling the antimeridian is one short run.
  let west = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  let turnedWest = Number.POSITIVE_INFINITY;
  let turnedEast = Number.NEGATIVE_INFINITY;

  const visit = (lng: CoordinateTree | undefined, lat: CoordinateTree | undefined) => {
    if (
      typeof lng !== "number" ||
      typeof lat !== "number" ||
      !Number.isFinite(lng) ||
      !Number.isFinite(lat)
    ) {
      return;
    }

    const turned = lng < 0 ? lng + DEGREES_PER_TURN : lng;
    west = Math.min(west, lng);
    east = Math.max(east, lng);
    turnedWest = Math.min(turnedWest, turned);
    turnedEast = Math.max(turnedEast, turned);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  };

  const walk = (coords: CoordinateTree) => {
    if (!isCoordinateList(coords)) {
      return;
    }

    // A list that opens on a number is a position: its longitude, then its latitude.
    if (typeof coords[0] === "number") {
      visit(coords[0], coords[1]);

      return;
    }

    for (const child of coords) {
      walk(child);
    }
  };

  for (const geometry of geometries) {
    // Flatten first so a GeometryCollection of any depth, including a doubly nested input,
    // contributes every leaf's coordinates.
    for (const leaf of flattenGeometries(geometry)) {
      walk(leaf.coordinates);
    }
  }

  if (south === Number.POSITIVE_INFINITY) {
    return null;
  }

  // The turned frame can only be narrower for a set spanning more than half the world as
  // written, and it is then narrower exactly when the set straddles the antimeridian rather than
  // wrapping the globe. Asking only then keeps a turn's rounding (a tiny negative longitude plus
  // 360 is 360) from reading a small set the long way round. A turned frame of no width on the
  // antimeridian is a set lying wholly on it, written from both sides, and it keeps its written
  // width. The turned box's west edge is brought back within [-180, 180], so only its east edge
  // runs past 180.
  const turnedSpan = turnedEast - turnedWest;
  const onAntimeridian = turnedSpan === 0 && turnedWest === LONGITUDE_LIMIT;
  if (east - west > LONGITUDE_LIMIT && !onAntimeridian && turnedSpan < east - west) {
    const shift = turnedWest > LONGITUDE_LIMIT ? DEGREES_PER_TURN : 0;

    return [turnedWest - shift, south, turnedEast - shift, north];
  }

  return [west, south, east, north];
};

/**
 * boundingBoxToPolygon turns a bounding box into the axis-aligned rectangle `Polygon` a
 * draw surface renders it as: one counter-clockwise ring of five positions starting at the
 * south-west corner, with the first repeated last to close it as GeoJSON requires.
 *
 * {@link boundsOf} over the result gives the box back for a box at most 180 degrees wide, one
 * whose `east` runs past 180 included, and for the whole-world box. A wider box whose edges lie
 * on either side of the prime meridian does not survive the round trip: its corners alone read
 * the narrow way round, so `[-170, s, 170, n]` comes back as `[170, s, 190, n]`. A reader of a
 * drawn rectangle that may be wider takes its extent from the ring's own corners instead.
 */
export const boundingBoxToPolygon = (bounds: BoundingBox): Polygon => {
  const [west, south, east, north] = bounds;

  return {
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
    type: "Polygon",
  };
};

/**
 * segmentLineCoordinates lays the coordinates of every line a geometry holds end to end, in the
 * order written: the path a segment is walked along.
 *
 * The lines are the ones {@link extractLines} answers: a `LineString` at any depth of a
 * `GeometryCollection` and each line of a `MultiLineString`. A directions segment's via
 * `MultiPoint` is no line and is left out. The index of a coordinate in the list is the index a
 * segment's stored analysis addresses it by (`from_index` and `to_index`).
 *
 * @param geometry The segment's geometry, or nothing.
 * @returns A list of the caller's own positions, empty for a geometry that holds no line.
 */
export const segmentLineCoordinates = (geometry: Geometry | null | undefined): Position[] =>
  // `flatMap`, not `push(...line.coordinates)`: a spread becomes an argument list, and an
  // argument list has an engine ceiling, around 125,000 in V8, that one imported GPX track of a
  // long ride reaches. It fails as a `RangeError` far from the import that produced the geometry.
  extractLines(geometry).flatMap((line) => line.coordinates);
