import type { ItinerarySegment } from "@mountaya/elements/data";
import { flattenGeometries } from "@mountaya/elements/geo";
import {
  buildInfoBands,
  carriesElevation,
  type profileCharacteristics,
  profileSpans,
} from "@mountaya/elements/profile";
import { METERS_PER_KILOMETER } from "@mountaya/elements/units";
import type { SurfaceType, TrailDifficultyType, WayType } from "@mountaya/studio";

/**
 * PaceSegmentOverlay is the two fields a re-time replaces on a segment, and it is
 * deliberately only two.
 *
 * A pace does not move the geometry, the surface under it, its way types or its
 * trail grade: those are properties of the ground rather than of who walks it. So
 * the overlay is typed against exactly what changes, and a wider payload could not
 * be applied here even if one arrived. Structural rather than an alias of the wire
 * type, so this component names what it consumes rather than importing a transport
 * shape it does not otherwise know about.
 */
export interface PaceSegmentOverlay {
  duration: ItinerarySegment["duration"];
  speed_info: ItinerarySegment["speed_info"];
}

/**
 * DEFAULT_BAND_COLOR is the neutral a stretch of curve falls back to when its segment carries
 * no color of its own. It mirrors the segment chooser's color circle, so a colorless segment
 * reads the same on the curve and in the list. A CSS value rather than a Mantine token
 * ("gray.6"): it is painted into an SVG gradient stop, which resolves custom properties and
 * does not resolve theme shorthands.
 */
const DEFAULT_BAND_COLOR = "var(--mantine-color-gray-6)";

/**
 * bandColor resolves the color one stretch of the curve is drawn in, in precedence order: the
 * organization's embed segment color when the surface carries one (so the whole route reads as
 * one line, matching what the embed's map paints), else the segment's own color, else the
 * neutral default.
 */
export const bandColor = (segmentColor: string | undefined, ownColor: string | null): string =>
  segmentColor ?? ownColor ?? DEFAULT_BAND_COLOR;

/**
 * profileModelOf derives what the profile draws from its segments: the chain the element walks,
 * a coloured stretch of curve per segment, and the analysis bands along the same axis.
 */
export const profileModelOf = (
  timedSegments: ItinerarySegment[],
  segmentColor: string | undefined,
) => {
  // One geometry list per segment, kept nested so each segment's own stretch of the axis
  // can be measured before they are flattened into the single collection the element
  // profiles as one curve.
  const parts = timedSegments.map((segment) => flattenGeometries(segment.geojson));
  const spans = profileSpans(parts);
  const geometries = parts.flat();

  return {
    // The chain the element walks. It draws its curve from the legs it is given, so handing
    // it the same array the spans below are cut from is what keeps the coloured stretches on
    // the stretches they name.
    chain: timedSegments.map((segment) => ({ geojson: segment.geojson, id: segment.id })),
    // One coloured stretch of curve per segment, so a multi-leg route reads as its legs
    // rather than as one line with the colours stated only in the chooser.
    curveColors: spans.map((span, index) => ({
      ...span,
      color: bandColor(segmentColor, timedSegments[index]?.color ?? null),
    })),
    geojson: { geometries, type: "GeometryCollection" } as const,
    // A 2D route drops the whole panel rather than showing the element's empty state. The
    // docked profile's height is what a floating panel is laid out around, so a surface
    // that reserves space to say it has nothing to show pushes the layers panel down for
    // no reason, and the caller's visibility logic already treats "no profile" as a
    // height of zero.
    hasElevation: carriesElevation(parts),
    slopeBands: buildInfoBands(timedSegments, (segment) => segment.slope_info),
    spans,
    // The resolved speed along the line, banded like its sibling bands. A plain number,
    // so it takes no vocabulary parameter: the wire states km/h and the readout converts.
    speedBands: buildInfoBands(timedSegments, (segment) => segment.speed_info),
    surfaceBands: buildInfoBands<SurfaceType>(timedSegments, (segment) => segment.surface_info),
    totalKm: (spans.at(-1)?.to ?? 0) / METERS_PER_KILOMETER,
    trailDifficultyBands: buildInfoBands<TrailDifficultyType>(
      timedSegments,
      (segment) => segment.trail_difficulty_info,
    ),
    waytypeBands: buildInfoBands<WayType>(timedSegments, (segment) => segment.way_type_info),
  };
};

/** ProfileModel is what {@link profileModelOf} derives from a profile's segments. */
export type ProfileModel = ReturnType<typeof profileModelOf>;

/** What {@link profileCharacteristics} answers: the figures of the summary strip. */
export type ProfileCharacteristics = ReturnType<typeof profileCharacteristics>;
