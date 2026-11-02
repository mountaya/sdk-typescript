import type { ProfileSample } from "../../../camera/rules/profileSamples.js";
import type { VideoDimensions } from "../../rules/videoConstants.js";
import type { UnitFormatOptions } from "./contract.js";

/**
 * NormalizedPoint is one elevation-curve vertex in the overlay's own unit square:
 * `x` is how far along the flight's extent the vertex sits, its distance over the
 * curve's `totalKm` (0 at the route's start, 1 where the flight ends),
 * `y` the fraction of the elevation band (0 at the curve's minimum elevation, 1 at
 * its maximum), and `slopeDeg` the local slope at the vertex (null where the
 * analysis carries none), the channel the slope-banded area fill tints each
 * column with. A renderer maps these onto its panel rectangle each frame, so the
 * curve scales to whatever panel size the design draws at without re-deriving the
 * geometry per frame.
 */
export interface NormalizedPoint {
  slopeDeg: number | null;
  x: number;
  y: number;
}

/**
 * ProfileCurve is the static curve metadata derived once from the per-frame
 * samples (the samples ARE the curve: they are ordered by progress/distance, one
 * per frame). It carries the normalized elevation `points` the graph design plots,
 * the `minElevation` / `maxElevation` the band spans (meters, both null when the
 * route carries no elevation at all), `highPointX` (the x of the summit, the first
 * maximum elevation, which the graph marks; null with no curve), `totalAscentM`
 * (the flight's total climb, the largest running ascent, which the D+ readout shows
 * as its total; null when no sample carries one), `hasMultipleSegments` (whether
 * more than one named segment appears across the samples, which gates the
 * segment-name readout), and `totalKm` (the flight's distance extent, the largest
 * sample distanceKm; null when there are no samples). The renderers compute the
 * remaining distance from it as `max(0, totalKm - sample.distanceKm)`. For a preset
 * plan that flies the full route, totalKm is the route total and the "TO GO"
 * readout reaches 0 at the end; for a director flight that covers only part of the
 * route, totalKm is that partial extent, so "TO GO" reaches 0 at the clip's end,
 * the correct narrative semantics in both cases. Building it once keeps the
 * per-frame composite a draw, not a recompute.
 */
export interface ProfileCurve {
  hasMultipleSegments: boolean;
  highPointX: number | null;
  maxElevation: number | null;
  minElevation: number | null;
  points: NormalizedPoint[];
  totalAscentM: number | null;
  totalKm: number | null;
}

/**
 * ProfileRenderer draws one design's live profile overlay onto a frame's 2D
 * context: it reads the moving readout from `sample` (this frame's values), the
 * static curve from `curve` (precomputed once), sizes itself to `dims` (the output
 * frame's pixel box), and localizes every number through `format`. It is a pure
 * Canvas2D function (no maplibre, no map handle), so the recorder composite and the
 * live-preview canvas drive the identical renderer for a WYSIWYG overlay. It draws
 * in place and returns nothing; it must never throw on a partial sample (a 2D route
 * with no elevation, a gap with no surface, a segment with no speed).
 */
export type ProfileRenderer = (
  ctx: CanvasRenderingContext2D,
  sample: ProfileSample,
  curve: ProfileCurve,
  dims: VideoDimensions,
  format: UnitFormatOptions,
) => void;

/**
 * clamp01 clamps a fraction to [0, 1], so a progress value slightly past either end still
 * maps onto the bar or the curve instead of drawing outside it.
 *
 * Here rather than in each design, because the designs share it, and per-design copies of
 * a clamp are how a design ends up clamping to a range the others do not.
 * `profile/rules/scale.ts` keeps a module-private twin for the SVG profile; publishing a
 * generic clamp to share it would put a lodash function on a map SDK's surface.
 */
export const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
