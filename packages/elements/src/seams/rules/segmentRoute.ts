/**
 * The routing seam an itinerary editor is handed, and the shape a route comes back in.
 *
 * A {@link SegmentRouteFn} is a socket rather than an implementation: an engine is given one
 * at `beginSegmentEdit` and routes without knowing what routes. That is what lets the default
 * over `@mountaya/client` and a host's own router be the same kind of thing to an engine, and
 * it is why the contract lives on a renderer-free entry: the answer shapes are read by an
 * elevation panel, a preview and a persistence layer that never draw a map.
 *
 * Nothing here reaches a renderer, a drawing library or the network. A second language
 * reimplements these shapes and supplies its own router against them.
 */

import type { LineString, Position } from "geojson";

import type { RoadAccessInfo, SurfaceType, TrailDifficultyType, WayType } from "@mountaya/client";

import type { IndexedInfo } from "../../profile/rules/routeProfile.js";

/**
 * SegmentRouteAnalysisEntry is one coordinate-index-ranged classification along a routed
 * line: the inclusive [from_index, to_index] window into the route geometry and the value (a
 * slope angle in degrees, a surface type, or a way type) classified over it. The shape is the
 * persisted segment's own analysis entry, so a live preview projects onto the panel's segment
 * without a second translation.
 */
export type SegmentRouteAnalysisEntry<T> = IndexedInfo<T>;

/**
 * SegmentRouteAnalysis is the surface/way-type/slope/trail-difficulty/speed analysis the Data
 * API returns alongside a routed line. Each list classifies a coordinate-index window within
 * the route's geometry. The arrays are present when the router is configured to compute them;
 * an unanalyzed router (or a route that yielded none) leaves the whole block undefined on
 * {@link SegmentRoute}.
 *
 * `speedInfo` is the RESOLVED travel speed (km/h) over each window: the per-edge speed the
 * route's duration was integrated over, slower on a climb and over a coarse surface, faster on
 * a descent. It is not the flat pace the route was asked for, and summing each window's length
 * over its value reproduces the route's duration. A plain number like `slopeInfo`, so it needs
 * no vocabulary of its own.
 */
export interface SegmentRouteAnalysis {
  slopeInfo: SegmentRouteAnalysisEntry<number>[];
  speedInfo: SegmentRouteAnalysisEntry<number>[];
  surfaceInfo: SegmentRouteAnalysisEntry<SurfaceType>[];
  trailDifficultyInfo: SegmentRouteAnalysisEntry<TrailDifficultyType>[];
  wayTypeInfo: SegmentRouteAnalysisEntry<WayType>[];
}

/**
 * SegmentRouteElevation is the per-route elevation summary the Data API returns: the altitude
 * range along the route in meters, the total gain/loss in meters, and the steepest
 * ascending/descending gradients in degrees. Present when the route geometry carries
 * elevation; absent for a 2D-only response.
 */
export interface SegmentRouteElevation {
  altitudeMax: number;
  altitudeMin: number;
  ascent: number;
  descent: number;
  gradientMax: number;
  gradientMin: number;
}

/**
 * SegmentRoute is the routed result a {@link SegmentRouteFn} returns for a set of vias: the
 * routed line geometry an engine renders plus its distance (meters) and duration (seconds),
 * and, when the router computed them, the elevation summary, the surface/way-type/slope
 * analysis and the restricted stretches the line follows.
 *
 * The renderer reads the geometry, the metrics and the restricted stretches, which it stripes
 * over the live line as the itinerary's tiles stripe them over a saved one; the other optional
 * blocks ride the same response so a live elevation panel can project them onto the segment
 * shape while the edit is open, without a second round trip. The authoritative analysis still
 * rides the whole-itinerary refetch on commit, so the live values are a preview and not a
 * persist source.
 *
 * One value crosses this whole seam: the router computes it, the engine renders it, and the
 * elevation panel projects it onto the segment. So it is declared once, here, beside the engine
 * that renders it, and `@mountaya/studio`, which depends on this package, aliases it as
 * `LiveSegmentRoute`.
 */
export interface SegmentRoute {
  analysis?: SegmentRouteAnalysis | undefined;
  distance: number;
  duration: number;
  elevation?: SegmentRouteElevation | undefined;
  geometry: LineString;
  /**
   * The stretches of the line that follow a way restricting who may pass, in the shape a
   * segment's `road_access_info` takes: each an inclusive window into the line's coordinates and
   * the raw access values tagged on it, which the renderer groups into the kind it shows.
   * Undefined when the router reports none, which draws no stretch.
   */
  roadAccessInfo?: readonly RoadAccessInfo[] | undefined;
}

/**
 * SEGMENT_ROUTE_REFUSED is the SegmentRouteFn outcome meaning "a route was
 * computed, and the user declined it". It is distinct from null: null says no
 * route exists and clears the line, while this says the route exists but must
 * not be adopted, so the engine reverts to the last accepted vias and keeps the
 * line already painted.
 *
 * The refusal is raised by whoever supplies the {@link SegmentRouteFn}, not by the engine:
 * only a surface can prompt, and only the host knows what makes a route unacceptable (a
 * tollway, an access-restricted way, a rule of its own). An engine is told the answer and
 * never asks the question.
 */
export const SEGMENT_ROUTE_REFUSED = "refused";

/**
 * SegmentRouteResult is what a SegmentRouteFn resolves to: the routed line,
 * null when no route can be formed, or SEGMENT_ROUTE_REFUSED when the user
 * declined the route that was formed.
 */
export type SegmentRouteResult = SegmentRoute | null | typeof SEGMENT_ROUTE_REFUSED;

/**
 * SegmentRouteOptions is what a {@link SegmentRouteFn} is handed beside the activity and the
 * vias, and a {@link SegmentAnalyzeFn} beside the activity and the line: the signal of the
 * request it answers.
 */
export interface SegmentRouteOptions {
  /**
   * Aborts as the engine drops the request: a request for other vias replaced it, or the edit
   * ended. A request for the same vias as one still in flight shares that call and its signal,
   * and aborts nothing.
   *
   * A router hands it to its own request, and reads it once the route has answered, before it
   * asks the user anything: a prompt raised for a route the engine has dropped is a question
   * about a line the reader no longer sees. Once it aborts a router may resolve to a route,
   * resolve to `null`, resolve to {@link SEGMENT_ROUTE_REFUSED} or reject: the engine draws,
   * reports and reverts nothing for a request it dropped, a route that lands after the route
   * of the request that replaced it included.
   *
   * @default No signal: a router called by hand, or by an engine that states none, is never
   *   told that its request was dropped.
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * SegmentRouteFn computes a route through the given vias for an activity slug,
 * resolving to the routed line + metrics. It is INJECTED at `beginSegmentEdit` rather than
 * reached for, so an engine routes without knowing what routes: the default over
 * `@mountaya/client` is `buildRouteFn` of `@mountaya/studio`, and a host with its own router
 * supplies that instead.
 * It resolves to null
 * when no route can be formed (fewer than two vias, or the router returns
 * none), which the engine renders as a cleared route, and to
 * SEGMENT_ROUTE_REFUSED when the user declined the computed route, which the
 * engine renders as a reverted via. TerraDraw ignores it.
 *
 * `options` carries the request's signal ({@link SegmentRouteOptions}). It is the last
 * parameter and optional, so a router written for the activity and the vias alone is one as it
 * stands.
 *
 * A router that asks the user before it answers asks nothing again of a via set it answered
 * before: the directions engine asks once more for the accepted vias as it reverts a refusal.
 */
export type SegmentRouteFn = (
  activitySlug: string,
  vias: Position[],
  options?: SegmentRouteOptions,
) => Promise<SegmentRouteResult>;

/**
 * SegmentAnalyzeFn resolves the elevation and the analysis of a freehand line for an activity
 * slug: the twin of {@link SegmentRouteFn} for the linestring engine. Where a router snaps vias to
 * a routed line, an analyzer reads the DRAWN line as it is, and resolves to a {@link SegmentRoute}
 * whose geometry is that line with each coordinate's altitude (a 3D LineString), carrying the
 * elevation summary and the surface, way-type and slope analysis a live elevation panel reads.
 * Like a router it is INJECTED at `beginSegmentEdit`, for the same reason and with the same
 * default. It resolves to null below two points (one point describes no line) or when the
 * analysis cannot be formed. The directions engine routes instead and never calls it.
 *
 * `options` carries the request's signal ({@link SegmentRouteOptions}): the linestring engine
 * hands one and aborts it as a newer change to the line supersedes the call and as the edit ends.
 * It is the last parameter and optional, so an analyzer written for the activity and the line
 * alone is one as it stands.
 */
export type SegmentAnalyzeFn = (
  activitySlug: string,
  line: Position[],
  options?: SegmentRouteOptions,
) => Promise<SegmentRoute | null>;
