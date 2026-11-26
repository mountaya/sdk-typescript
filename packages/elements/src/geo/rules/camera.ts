/**
 * Camera constraints: the zoom range a map may use, and the box it may pan within.
 *
 * An organization configures safety rules that bound both. This module turns those raw
 * settings into values MapLibre accepts, which is not a pass-through: a range MapLibre
 * rejects at construction, or a bound tighter than the view being framed, both produce
 * failures that name the renderer rather than the setting behind them. A pan lock MapLibre
 * cannot hold at all is refused here for the same reason, in words that quote the setting.
 *
 * Pure Web Mercator arithmetic. Nothing here touches a map instance.
 */

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import { DEGREES_PER_TURN, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import { METERS_PER_DEGREE_MEAN_SPHERE } from "./geodesy.js";
import { LONGITUDE_LIMIT } from "./longitude.js";
import type { BoundingBox, FitBoundsPadding } from "./types.js";
import { groundMetersPerPixel, METERS_PER_DEGREE_WEB_MERCATOR } from "./webMercator.js";

/**
 * TILE_ZOOM_MIN and TILE_ZOOM_MAX are the zoom span the tile API serves tiles for.
 *
 * Below the minimum there are no tiles at all; above the maximum a renderer only overzooms
 * the deepest tile, which is blurry rather than broken. An organization's editable zoom
 * range is bounded by this span.
 */
export const TILE_ZOOM_MIN = 5;

/**
 * TILE_ZOOM_MAX is the deepest zoom the tile API serves tiles for; {@link TILE_ZOOM_MIN} states
 * the span.
 */
export const TILE_ZOOM_MAX = 18;

/**
 * EFFECTIVE_MIN_ZOOM_FLOOR is the floor applied to any configured minimum zoom.
 *
 * An organization with a tighter minimum keeps its setting; a more permissive one (0, 1 or
 * 2) is clamped up to this floor, so the regional centroid of a very large country, which
 * can sit as low as zoom 3, is never the furthest a user can pan out to.
 */
export const EFFECTIVE_MIN_ZOOM_FLOOR = 3;

/**
 * ZOOM_BUFFER is headroom for the effective-zoom drift that pitch and terrain elevation
 * introduce near mountains. It applies to the maximum only; the minimum uses the hard
 * floor above.
 */
export const ZOOM_BUFFER = 1;

/**
 * EFFECTIVE_ZOOM_MIN_SPAN is the span {@link effectiveZoomBounds} keeps between the
 * floored minimum and the buffered maximum.
 *
 * MapLibre requires a maximum strictly greater than the minimum: `setMaxZoom` throws on
 * an equal or inverted pair, and map construction fails with it. A narrow configured range
 * would otherwise let the buffer pull the maximum below the minimum, so this span
 * guarantees a valid result while preserving the configured minimum, which is the
 * security-relevant end.
 */
export const EFFECTIVE_ZOOM_MIN_SPAN = 1;

/** ZoomBounds is a configured safety zoom range, as it arrives in organization settings. */
export interface ZoomBounds {
  zoomMax: number;
  zoomMin: number;
}

/**
 * effectiveZoomBounds turns a configured safety zoom range into a usable camera range: the
 * minimum clamped up to {@link EFFECTIVE_MIN_ZOOM_FLOOR}, and the maximum pulled in by
 * {@link ZOOM_BUFFER} to leave headroom for pitch and terrain drift.
 *
 * The buffered maximum never falls to or below the floored minimum, which would break the map
 * outright ({@link EFFECTIVE_ZOOM_MIN_SPAN} says why).
 */
export const effectiveZoomBounds = ({
  zoomMax,
  zoomMin,
}: ZoomBounds): { maxZoom: number; minZoom: number } => {
  const minZoom = Math.max(zoomMin, EFFECTIVE_MIN_ZOOM_FLOOR);

  return {
    maxZoom: Math.max(zoomMax - ZOOM_BUFFER, minZoom + EFFECTIVE_ZOOM_MIN_SPAN),
    minZoom,
  };
};

/**
 * MAX_BOUNDS_PAD_FRACTION is how far {@link paddedMaxBounds} grows a lock beyond the box it is
 * given, as a fraction of that box's span on each side.
 *
 * Deliberately generous, at half the span per side: a lock grown from the framed view leaves room
 * to pan around the framing and to zoom out from it, where a lock the size of the view would hold
 * the camera where the fit put it.
 */
export const MAX_BOUNDS_PAD_FRACTION = 0.5;

/**
 * MAX_BOUNDS_MIN_PAD_DEG is the per-side floor, in WGS 84 degrees, that the padding never
 * drops below, so a very short itinerary, whose box span is near zero, still yields a box
 * that can be panned within rather than a pinhole the camera cannot satisfy.
 */
export const MAX_BOUNDS_MIN_PAD_DEG = 0.05;

/**
 * WEB_MERCATOR_MAX_LAT is the latitude, north and south, beyond which the Web Mercator
 * projection (and therefore MapLibre's `maxBounds`) is undefined. Padding a near-pole
 * itinerary can push a box past it, so padded bounds are clamped here.
 */
export const WEB_MERCATOR_MAX_LAT = 85.051129;

/** Clamp value into the inclusive [min, max] range. */
const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/**
 * canonicalLongitudes writes a box's west and east edges, already ordered, in the form every
 * box here takes: the west edge within [-180, 180] and the east edge at most a turn east of it,
 * running past 180 when the box crosses the antimeridian, which is how `boundsOf` writes such a
 * box. A longitude is an angle, so an edge beyond the range is brought back by whole turns
 * rather than clamped onto the antimeridian. A box a turn or more wide covers every longitude,
 * and a box with an edge at an infinity is that wide, so both are written [-180, 180], the whole
 * world; brought back a turn at a time, they would read as a narrow box somewhere else. NaN on
 * either edge, or both edges at the same infinity, place the box at no longitude, and both edges
 * answer NaN. So does a pair handed east first with an edge at an infinity: it has no width to
 * keep and no whole turn brings its infinite edge back.
 */
const canonicalLongitudes = (west: number, east: number): [number, number] => {
  const span = east - west;
  if (span >= DEGREES_PER_TURN) {
    return [-LONGITUDE_LIMIT, LONGITUDE_LIMIT];
  }

  // NaN on either edge, or two edges at the same infinity, leave no span to place. A span of
  // negative infinity is a pair handed east first with an infinite edge, which is placed nowhere
  // either: brought back by whole turns it would answer one finite edge beside an infinite one.
  if (Number.isNaN(span) || span === Number.NEGATIVE_INFINITY) {
    return [Number.NaN, Number.NaN];
  }

  // The whole turns that bring the west edge back within [-180, 180], and none for a box whose
  // west edge is already there, so a west edge on 180 itself stays where it is written.
  const turns =
    west < -LONGITUDE_LIMIT || west > LONGITUDE_LIMIT
      ? Math.floor((west + LONGITUDE_LIMIT) / DEGREES_PER_TURN)
      : 0;

  return [west - turns * DEGREES_PER_TURN, east - turns * DEGREES_PER_TURN];
};

/**
 * WORLD_LOCK_HALF_SPAN is half the width, in degrees, of the lock {@link maxBoundsLongitudes}
 * writes for the whole world: a hair under half a turn, the whole-world range MapLibre writes for
 * itself. `maxBounds` wraps both edges of a lock into one world before it measures the lock, so
 * the edges of a lock exactly a turn wide meet, and MapLibre 6.10 throws on it.
 */
const WORLD_LOCK_HALF_SPAN = LONGITUDE_LIMIT - 1e-10;

/**
 * maxBoundsLongitudes writes a pan lock's west and east edges as MapLibre's `maxBounds` takes
 * them.
 *
 * A lock narrower than a turn keeps the width it is written with: its west edge is brought within
 * [-180, 180] by whole turns and its east edge follows, running past 180 when the lock crosses the
 * antimeridian, as {@link normalizeBoundingBox} writes a box. A lock a turn or more wide covers
 * every longitude, and is written as the whole world a hair under a turn wide, 180 - 1e-10 degrees
 * either side of the lock's centre, so the seam sits opposite what the lock is about. The centre
 * is brought within [-180, 180] first, so the hair between the edges survives rounding however
 * many turns out the lock is written.
 *
 * `maxBounds` wraps both edges of a lock into one world before it measures the lock, so the edges
 * of a lock exactly a turn wide meet, and MapLibre throws a `TypeError` from inside its transform.
 * This rule is the one place the whole-world lock is written: {@link paddedMaxBounds} writes its
 * padded lock through it, and so do `MountayaMap.setConstraints` and the editor client's
 * `setConstraints`, so one lock reaches MapLibre with the same edges whichever of them writes it.
 *
 * @param west The lock's west edge, in WGS 84 degrees.
 * @param east The lock's east edge, in WGS 84 degrees, at or east of `west`. A lock across the
 *   antimeridian is written with its east edge past 180. Finite edges written east first are
 *   answered in the order they are given, never reordered: a renderer reads that pair as a lock
 *   across the antimeridian.
 * @returns The west and east edges `maxBounds` takes. A lock with an edge at an infinity is as
 *   wide as the world and has no centre, so it is centred on the prime meridian. NaN on either
 *   edge, both edges at the same infinity, or edges written east first with one at an infinity,
 *   place the lock at no longitude, and both edges answer NaN.
 *
 * @example
 * ```ts
 * maxBoundsLongitudes(5, 7); // [5, 7]
 * maxBoundsLongitudes(179.5, 180.5); // [179.5, 180.5], across the antimeridian
 * maxBoundsLongitudes(-200, 200); // [-179.9999999999, 179.9999999999], the whole world
 * ```
 */
export const maxBoundsLongitudes = (west: number, east: number): [west: number, east: number] => {
  if (!(east - west >= DEGREES_PER_TURN)) {
    return canonicalLongitudes(west, east);
  }

  // The centre is brought within [-180, 180] first, so the hair between the edges survives
  // rounding however many turns out the box is written.
  const middle = (west + east) / 2;
  const centre = Number.isFinite(middle) ? canonicalLongitudes(middle, middle)[0] : 0;

  return canonicalLongitudes(centre - WORLD_LOCK_HALF_SPAN, centre + WORLD_LOCK_HALF_SPAN);
};

/**
 * quoteMaxBounds writes a pan lock the way a refusal quotes it: the value the caller wrote, as
 * JSON, with NaN and the infinities spelled out where JSON writes `null`. It never throws: a
 * value JSON refuses is written as {@link printValue} writes it.
 *
 * @param written The lock as it is written: a `BoundingBox`, or any other shape a renderer takes
 *   for bounds.
 * @returns The quote, with no space in it, such as `[NaN,45,6,46]`.
 */
export const quoteMaxBounds = (written: object): string => printValue(written);

/**
 * refuseMaxBoundsWithNoArea throws for a pan lock that encloses no area: one with an edge at no
 * finite coordinate, one with no width, and one with no height.
 *
 * MapLibre wraps both longitude edges of a lock into one world and divides the canvas by the
 * width between them, and by the height between its latitude edges. A lock whose west and east
 * edges fall on one meridian, or whose south and north edges are one parallel, measures nothing,
 * and MapLibre throws a `TypeError` from inside its transform that names nothing the caller
 * wrote. A lock a turn or more wide never arrives here in that state when its longitudes are
 * written by {@link maxBoundsLongitudes}, a hair under a turn.
 *
 * An edge is at no finite coordinate when a box holds NaN, when both its longitudes are at one
 * infinity ({@link normalizeBoundingBox} answers NaN for both), and when a pair of corners lies at
 * opposite infinities with the eastern one first, which no world-wide lock replaces. A box whose
 * two latitudes both lie past the limit the projection draws to is held onto one parallel there,
 * and the refusal names that parallel, since the box as written has a height.
 *
 * `MountayaMap.setConstraints` and the editor client's `setConstraints` both refuse through this
 * rule, so one lock is refused in the same words whichever of the two is handed it.
 *
 * @param edges The lock's west, south, east and north edges as they are about to be handed to
 *   MapLibre. An east edge west of the west edge is a lock across the antimeridian, which is how
 *   MapLibre reads a pair of corners written that way.
 * @param written What the refusal quotes: the `BoundingBox` the caller wrote, or the quote of a
 *   lock written in another shape ({@link quoteMaxBounds} writes one).
 * @throws {MountayaElementsError} When the lock has an edge at no finite coordinate, no width or
 *   no height.
 */
export const refuseMaxBoundsWithNoArea = (
  edges: Readonly<BoundingBox>,
  written: BoundingBox | string,
): void => {
  const [west, south, east, north] = edges;
  const heldOntoOneParallel = typeof written !== "string" && written[1] !== written[3];
  // Two edges a whole number of turns apart, none included, fall on one meridian: a box written
  // with one longitude twice, and a pair across the antimeridian whose corners meet on it.
  const defect = !edges.every(Number.isFinite)
    ? "has an edge at no finite coordinate"
    : (east - west) % DEGREES_PER_TURN === 0
      ? "has no width: its west and east edges are one meridian"
      : south !== north
        ? null
        : heldOntoOneParallel
          ? "has no height: held within the latitudes a map draws, its south and north edges " +
            `are one parallel, ${south}`
          : "has no height: its south and north edges are one parallel";
  if (defect === null) {
    return;
  }

  const quoted = typeof written === "string" ? written : quoteMaxBounds(written);

  throw new MountayaElementsError(
    `The maxBounds ${quoted} ${defect}. A pan lock needs an area to hold the camera in: give it ` +
      "two finite longitudes that differ and two finite latitudes that differ, or pass null to " +
      "lift the lock.",
  );
};

/**
 * paddedMaxBounds grows a box into a pan lock `maxBounds` takes. Each side is pushed out by
 * {@link MAX_BOUNDS_PAD_FRACTION} of that axis' span, floored at {@link MAX_BOUNDS_MIN_PAD_DEG}.
 * Longitude pads by the longitude span and latitude by the latitude span independently, so a long
 * thin box keeps a proportionate margin on each axis rather than a square one.
 *
 * `maxBounds` holds a canvas-sized box around the centre inside the lock: MapLibre pans the centre
 * back when that box would cross an edge, and zooms in while the lock is narrower than the canvas.
 * So a lock that must never clamp a framing is grown from the framed view, the framing camera's
 * centre grown by half the canvas each way ({@link boundsWithPixelPadding} answers it), rather
 * than from the itinerary. Pitch and bearing stay free.
 *
 * Latitude is clamped to the Web Mercator limit, so a box near a pole never hands MapLibre an
 * out-of-range bound. Longitude is not clamped: it is written as {@link normalizeBoundingBox}
 * writes it, so a lock padded past the antimeridian runs across it with its east edge past 180,
 * and a box that crosses the antimeridian (its east edge past 180, as `boundsOf` frames it) is
 * locked across the line rather than cut at it. A lock that pads to a turn or more is the whole
 * world, written a hair under a turn wide around the box's centre: `maxBounds` takes that, and
 * throws on a lock exactly a turn wide. {@link maxBoundsLongitudes} writes both edges, from the
 * padded ones.
 *
 * Each axis is ordered low to high before it is padded, as {@link normalizeBoundingBox} orders
 * one: a box written from its north-east corner pads to the lock its south-west spelling pads to,
 * and a west edge east of the east edge is never read as a box across the antimeridian.
 */
export const paddedMaxBounds = (bounds: BoundingBox): BoundingBox => {
  const [a, b, c, d] = bounds;
  const west = Math.min(a, c);
  const east = Math.max(a, c);
  const south = Math.min(b, d);
  const north = Math.max(b, d);
  const padLng = Math.max((east - west) * MAX_BOUNDS_PAD_FRACTION, MAX_BOUNDS_MIN_PAD_DEG);
  const padLat = Math.max((north - south) * MAX_BOUNDS_PAD_FRACTION, MAX_BOUNDS_MIN_PAD_DEG);
  const [lockWest, lockEast] = maxBoundsLongitudes(west - padLng, east + padLng);

  return [
    lockWest,
    clamp(south - padLat, -WEB_MERCATOR_MAX_LAT, WEB_MERCATOR_MAX_LAT),
    lockEast,
    clamp(north + padLat, -WEB_MERCATOR_MAX_LAT, WEB_MERCATOR_MAX_LAT),
  ];
};

/**
 * boundsWithPixelPadding grows a box outward by a per-edge SCREEN padding in CSS pixels,
 * converted to degrees at the given MapLibre zoom and centre latitude: the ground the box and its
 * insets cover together when the box is framed with that padding at that zoom.
 *
 * Along the axis that sets a fit's zoom, that is the whole framed view; along the other axis the
 * canvas shows more, by a margin only the canvas size gives. The view a camera shows is its centre
 * grown by half the canvas's width to each side and half its height up and down, at its zoom, and
 * a pan lock that never clamps the framing is grown from that view (see {@link paddedMaxBounds}).
 *
 * A pixel spans the ground `groundMetersPerPixel` answers, on MapLibre's 512-pixel world, so at
 * zoom 12 on latitude 45.5 a 100-pixel inset grows each edge by 0.017166 degrees of longitude
 * and 0.012032 of latitude. The centre latitude is clamped to the Web Mercator limit so the
 * resolution stays positive, and a non-finite zoom pads nothing. The per-edge conversion is a
 * local linear approximation, close at the zooms a route is framed at. The box's edges are moved
 * as written, so a box whose east edge runs past 180 grows past it.
 */
export const boundsWithPixelPadding = (
  bounds: BoundingBox,
  padding: FitBoundsPadding,
  zoom: number,
  centerLat: number,
): BoundingBox => {
  const edges =
    typeof padding === "number"
      ? { bottom: padding, left: padding, right: padding, top: padding }
      : padding;

  const clampedLat = clamp(centerLat, -WEB_MERCATOR_MAX_LAT, WEB_MERCATOR_MAX_LAT);
  // A degree of latitude spans about the same ground everywhere, while on Web Mercator a pixel
  // spans the same degrees of longitude at every latitude: the ground a pixel covers at the
  // equator, over the ground a degree of longitude covers there.
  const degLatPerPixel = groundMetersPerPixel(zoom, clampedLat) / METERS_PER_DEGREE_WEB_MERCATOR;
  const degLngPerPixel = groundMetersPerPixel(zoom, 0) / METERS_PER_DEGREE_WEB_MERCATOR;

  const [west, south, east, north] = bounds;

  return [
    west - edges.left * degLngPerPixel,
    south - edges.bottom * degLatPerPixel,
    east + edges.right * degLngPerPixel,
    north + edges.top * degLatPerPixel,
  ];
};

/**
 * normalizeBoundingBox puts a box into canonical form: each axis ordered low to high, the
 * west edge within [-180, 180], and latitudes clamped to the Web Mercator limit.
 *
 * A box drawn from its north-east corner towards the south-west arrives inverted on both axes,
 * and an inverted box breaks every consumer downstream: MapLibre's bounds, a camera fit, and a
 * tile-intersection test all assume min/max ordering. So a west edge greater than the east edge
 * is read as a box drawn from its east corner and ordered, never as a box crossing the
 * antimeridian.
 *
 * A box that crosses the antimeridian is written with its east edge past 180, as `boundsOf`
 * frames one, and keeps that form: `[179.5, s, 180.5, n]` is one degree wide across the line,
 * and MapLibre frames and bounds it that way. A longitude outside the range is brought back by
 * whole turns rather than clamped, so `[-180.5, s, -179.5, n]` reads as that same box, and a box
 * a turn or more wide, or with a longitude at an infinity, is the whole world,
 * `[-180, s, 180, n]`. A NaN longitude, or both at the same infinity, answers NaN for both.
 * `maxBounds` throws on the whole world written that way, so a pan lock takes its longitudes
 * from {@link maxBoundsLongitudes}, as {@link paddedMaxBounds} does. A box that is not four
 * numbers, such as the six of a box that states altitudes, is no box, and each edge is NaN.
 */
export const normalizeBoundingBox = (bounds: BoundingBox): BoundingBox => {
  // Typed as four numbers, and still whatever a caller read off the wire: the first four of six
  // would be read as the box from the west edge to the first altitude.
  if (bounds.length !== 4) {
    return [Number.NaN, Number.NaN, Number.NaN, Number.NaN];
  }

  const [a, b, c, d] = bounds;
  const [west, east] = canonicalLongitudes(Math.min(a, c), Math.max(a, c));

  return [
    west,
    clamp(Math.min(b, d), -WEB_MERCATOR_MAX_LAT, WEB_MERCATOR_MAX_LAT),
    east,
    clamp(Math.max(b, d), -WEB_MERCATOR_MAX_LAT, WEB_MERCATOR_MAX_LAT),
  ];
};

/**
 * specificationBounds reads the box a collection specification states (`TileSpecification.bbox`)
 * in the form every other box here takes, where the answer is received and before anything makes
 * it canonical.
 *
 * The API writes a box across the antimeridian as RFC 7946 §5.2 does, with its west edge greater
 * than its east one: itineraries near 179.8 and -179.9 degrees answer `[179.8, s, -179.9, n]`.
 * This package writes the same box with its east edge past 180, as {@link boundsOf} frames one,
 * so it answers `[179.8, s, 180.1, n]`, 0.3 degrees wide. {@link normalizeBoundingBox} reads a
 * west edge greater than the east one as a box drawn from its east corner, so the answer handed
 * to it as received would be ordered into a box 359.7 degrees wide, and a camera fitted or locked
 * to it would show the whole world.
 *
 * A box with its west edge at or below its east one is answered as it came, and null, the
 * specification of a collection with nothing to fit to, stays null.
 *
 * @example
 * ```ts
 * import { specificationBounds } from "@mountaya/elements/geo";
 *
 * specificationBounds([179.8, -17, -179.9, -16]); // [179.8, -17, 180.1, -16]
 * specificationBounds([5.9, 45.8, 10.5, 47.8]); // [5.9, 45.8, 10.5, 47.8]
 * specificationBounds(null); // null
 * ```
 */
export const specificationBounds = (bbox: BoundingBox | null): BoundingBox | null => {
  if (bbox === null) {
    return null;
  }

  const [west, south, east, north] = bbox;

  return west > east ? [west, south, east + DEGREES_PER_TURN, north] : bbox;
};

/**
 * LOCATE_MAX_ZOOM is the highest zoom a device fix is framed at, so a fix precise to a few meters
 * frames a street rather than a doorway.
 */
export const LOCATE_MAX_ZOOM = 16;

/**
 * accuracyBounds answers the box a device fix is framed by: the square around its position its
 * accuracy radius spans, on the Web Mercator sphere the camera frames it on.
 *
 * The radius is an arc of the sphere's circumference, so it spans 360 times the radius over the
 * circumference in degrees of latitude, and that over the cosine of the latitude in degrees of
 * longitude, where a degree of longitude is shorter. A coarse fix frames a wide box and a precise
 * one a narrow one, which {@link LOCATE_MAX_ZOOM} holds from slamming to the deepest zoom. A box
 * across the antimeridian keeps its east edge past 180, as every box here does.
 *
 * @param center The fix, `[longitude, latitude]`.
 * @param radiusMeters How far from it the device may stand, in meters.
 * @returns The box, `[west, south, east, north]`.
 */
export const accuracyBounds = (
  center: readonly [longitude: number, latitude: number],
  radiusMeters: number,
): BoundingBox => {
  const [longitude, latitude] = center;
  const latitudeSpan = radiusMeters / METERS_PER_DEGREE_WEB_MERCATOR;
  const longitudeSpan = latitudeSpan / Math.cos(latitude * DEGREES_TO_RADIANS);

  return [
    longitude - longitudeSpan,
    latitude - latitudeSpan,
    longitude + longitudeSpan,
    latitude + latitudeSpan,
  ];
};

/**
 * boundingBoxSpanMeters approximates a box's ground width and height in meters, so an area
 * can be described at human scale ("about 156 × 111 km") rather than as four raw degrees.
 *
 * Width is measured across the box's mid-latitude, where a degree of longitude shortens
 * towards the poles; height is the latitude span, which is very nearly constant. Both are ground
 * meters on the mean sphere ({@link METERS_PER_DEGREE_MEAN_SPHERE}), the sphere a route's length
 * is measured on, so a span and a distance stated side by side are the same meters. They are
 * spherical-earth approximations: ample for a label, not for a measurement. The box is read as
 * {@link normalizeBoundingBox} writes it, so a box crossing the antimeridian is measured across
 * the line.
 */
export const boundingBoxSpanMeters = (bounds: BoundingBox): { height: number; width: number } => {
  const [west, south, east, north] = normalizeBoundingBox(bounds);
  const midLat = (south + north) / 2;

  return {
    height: (north - south) * METERS_PER_DEGREE_MEAN_SPHERE,
    width: (east - west) * METERS_PER_DEGREE_MEAN_SPHERE * Math.cos(midLat * DEGREES_TO_RADIANS),
  };
};
