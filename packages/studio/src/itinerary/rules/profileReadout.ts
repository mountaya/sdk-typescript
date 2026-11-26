import { type AspectCardinal, aspectCardinal } from "@mountaya/elements/geo";
import type { OverlayFeature, ProfileMarkerIcon } from "@mountaya/elements/map-client";
import {
  bandValueAt,
  distanceToFraction,
  type ElevationPoint,
  type InfoBand,
} from "@mountaya/elements/profile";
import { convertProportion, METERS_PER_KILOMETER } from "@mountaya/elements/units";

import type { SurfaceType, TrailDifficultyType, WayType } from "../../rules/types.js";

/**
 * PROFILE_MARKER_THROTTLE_MS is the least time, in milliseconds, between two placements of the
 * map marker that follows the pointer along the elevation profile, while the pointer stays on
 * the chart.
 *
 * A chart reports a hover for every pixel the pointer crosses, and each write moves a marker on
 * the map. The contract a surface keeps with it:
 *
 * - the first hover of a burst is written at once;
 * - a hover inside the window is held, and a later one inside the same window replaces it;
 * - the held hover is written when the window ends, so the marker always comes to rest where
 *   the pointer did;
 * - leaving the chart clears the marker at once and drops the held hover, which would
 *   otherwise put the marker back with no pointer over the chart;
 * - a leave ends the window, so the next hover is the first of a new burst and is written at
 *   once, however soon it follows.
 *
 * It is a rate a map can redraw at, never a duration the product chose, so a surface keeps it on
 * the runtime's timer and not on the `Clock` seam.
 */
export const PROFILE_MARKER_THROTTLE_MS = 60;

/**
 * ProfileMarkerBadge is the colour pair the follow-marker's head is painted in: the chip behind
 * the activity's silhouette, and the tint the silhouette is drawn in.
 *
 * Both are CSS colours and both are the rendering surface's to choose, since the marker is meant
 * to match the activity badge that surface already draws.
 */
export interface ProfileMarkerBadge {
  /** The chip behind the silhouette, as a CSS colour. */
  readonly background: string;
  /** The tint the silhouette is drawn in, as a CSS colour. */
  readonly color: string;
}

/**
 * profileMarkerIcon composes the head the map's follow-marker wears while a reader scrubs the
 * elevation profile, or answers null for the plain pin.
 *
 * `iconUrl` is the host's artwork resolver: the address of an activity's silhouette, or
 * undefined when the host ships none for that activity. `badge` is the colour pair the head is
 * painted in.
 *
 * Null in both absences, and they are the same answer for different reasons: an itinerary with
 * no activity has no silhouette to wear, and a host with no artwork for the one it names has
 * none to give. A head composed without a URL would ask the map to load nothing, which draws an
 * empty tinted disc where the marker already knows how to draw a plain pin.
 *
 * @example
 * ```ts
 * declare const lngLat: [number, number];
 *
 * const icon = profileMarkerIcon("hiking-and-trail", (slug) => `/activities/${slug}.webp`, {
 *   background: "rgba(0, 0, 0, 0.04)",
 *   color: "rgb(100, 116, 139)",
 * });
 * await bus.dispatch(ctx, "studio.itinerary.profileMarker.set", { icon, lngLat });
 * ```
 */
export const profileMarkerIcon = (
  activitySlug: string | null | undefined,
  iconUrl: (slug: string) => string | undefined,
  badge: ProfileMarkerBadge,
): Extract<ProfileMarkerIcon, { url: string }> | null => {
  const url = activitySlug ? iconUrl(activitySlug) : undefined;

  return url === undefined ? null : { background: badge.background, color: badge.color, url };
};

/**
 * ProfileCursorBands is the analysis an elevation profile holds along its distance axis, as the
 * cursor readout reads it: one band list per quantity, each on the axis `buildInfoBands` from
 * `@mountaya/elements/profile` lays out, with the length of that axis.
 */
export interface ProfileCursorBands {
  /** The signed gradient along the line, in degrees: positive uphill, negative downhill. */
  readonly slopeBands: InfoBand<number>[];
  /** The speed resolved along the line, in kilometers per hour. */
  readonly speedBands: InfoBand<number>[];
  /** The surface under the line. */
  readonly surfaceBands: InfoBand<SurfaceType>[];
  /** The length of the axis every band is laid out on, in kilometers. */
  readonly totalKm: number;
  /** The trail grade along the line. */
  readonly trailDifficultyBands: InfoBand<TrailDifficultyType>[];
  /** The kind of way under the line. */
  readonly waytypeBands: InfoBand<WayType>[];
}

/**
 * ProfileCursorReadout is what an elevation profile states about the point under its cursor,
 * as values: a surface formats each in the reader's units and language, and leaves out the cell
 * of a member that is null.
 *
 * The analysis members (`aspect`, `slopeDegrees`, `surface`, `trailDifficulty`, `waytype`) are
 * null for a reader who is not shown the analysis, and null where the route carries none at the
 * point. `speedKmh` is not one of them: it is null only where no speed band covers the point.
 */
export interface ProfileCursorReadout {
  /** The compass heading the slope under the point faces, or null. */
  readonly aspect: AspectCardinal | null;
  /** How far along the route the point is, in meters from its start. */
  readonly distanceMeters: number;
  /** The ground's height at the point, in meters above sea level. */
  readonly elevationMeters: number;
  /** How far along the route the point is, as a whole percent from 0 to 100. */
  readonly progressPercent: number;
  /** The gradient at the point, in degrees, or null. */
  readonly slopeDegrees: number | null;
  /** The speed resolved at the point, in kilometers per hour, or null. */
  readonly speedKmh: number | null;
  /** The surface at the point, or null. Never `unknown`. */
  readonly surface: Exclude<SurfaceType, "unknown"> | null;
  /** The trail grade at the point, or null. Never `unknown`. */
  readonly trailDifficulty: Exclude<TrailDifficultyType, "unknown"> | null;
  /** The kind of way at the point, or null. */
  readonly waytype: WayType | null;
}

/**
 * numberOf reads one numeric property of a terrain sample, or null when it carries none.
 *
 * A member that is not a finite number is read as absent: another type, `NaN` or an infinity.
 * A sample a host builds can hold `NaN` for a pixel with no data, and a readout that took it
 * would state `NaN` where the route's own figure, or nothing, is the answer.
 */
const numberOf = (sample: OverlayFeature | null, key: string): number | null => {
  const value = sample?.[key];

  return typeof value === "number" && Number.isFinite(value) ? value : null;
};

/**
 * profileCursorReadout resolves what an elevation profile states about the point under its
 * cursor.
 *
 * - `point` is the hovered sample of the profile's own series: its distance along the route
 *   and the elevation the route's geometry carries there, both in meters.
 * - `sample` is the terrain read under the point's coordinate, or null when no terrain is
 *   loaded. It is read for `elevation` (meters), `slope` (degrees) and `aspect` (a compass
 *   bearing in degrees); a member that is not a finite number is read as absent.
 * - `bands` is the route's analysis along the same axis.
 * - `insights` is whether this reader is shown the analysis. A studio answers it from the
 *   viewer's entitlement, and an embed from what its publisher switched on.
 *
 * Each cell has one source, and where two could answer the choice is deliberate:
 *
 * - **Elevation** prefers the terrain sample and falls back to the route's own, so the cell is
 *   never empty. It is shown to every reader.
 * - **Slope** prefers the route's band over the terrain sample. The sample is an unsigned
 *   steepness, so a descent read from it would state a climb; the band carries the sign. The
 *   sample answers only where no band covers the point.
 * - **Speed** is the band's value and nothing else. A segment's own pace is the level-ground
 *   figure the travel-time model starts from, a different quantity under the same label, so no
 *   band means no speed.
 * - **Surface and trail grade** drop `unknown`: the readout states what the ground is, and "not
 *   tagged here" is no property of the ground.
 * - **Progress** is the point's share of the axis, rounded to a whole percent, and 0 on an axis
 *   of no length.
 *
 * @example
 * ```ts
 * declare const hovered: ElevationPoint;
 * declare const map: MapClient;
 * declare const bands: ProfileCursorBands;
 * declare const units: UnitFormatOptions;
 *
 * const [lng, lat] = hovered.lngLat;
 * const readout = profileCursorReadout(hovered, map.sampleOverlayAt([lng, lat]), bands, true);
 * const slope = readout.slopeDegrees === null ? "" : formatSlope(readout.slopeDegrees, units);
 * ```
 */
export const profileCursorReadout = (
  point: Pick<ElevationPoint, "distance" | "elevation">,
  sample: OverlayFeature | null,
  bands: ProfileCursorBands,
  insights: boolean,
): ProfileCursorReadout => {
  // The division the band axis itself is built with, so a point on a band's edge lands on the
  // side of it the bars draw it on.
  const distanceKm = point.distance / METERS_PER_KILOMETER;
  const surface = bandValueAt(bands.surfaceBands, distanceKm);
  const trailDifficulty = bandValueAt(bands.trailDifficultyBands, distanceKm);

  return {
    aspect: insights ? aspectCardinal(numberOf(sample, "aspect")) : null,
    distanceMeters: point.distance,
    elevationMeters: numberOf(sample, "elevation") ?? point.elevation,
    progressPercent: Math.round(
      convertProportion(distanceToFraction(distanceKm, bands.totalKm), "ratio", "percent"),
    ),
    slopeDegrees: insights
      ? (bandValueAt(bands.slopeBands, distanceKm) ?? numberOf(sample, "slope"))
      : null,
    speedKmh: bandValueAt(bands.speedBands, distanceKm),
    surface: insights && surface !== null && surface !== "unknown" ? surface : null,
    trailDifficulty:
      insights && trailDifficulty !== null && trailDifficulty !== "unknown"
        ? trailDifficulty
        : null,
    waytype: insights ? bandValueAt(bands.waytypeBands, distanceKm) : null,
  };
};
