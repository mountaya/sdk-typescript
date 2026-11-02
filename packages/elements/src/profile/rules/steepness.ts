/**
 * STEEPNESS_OVERLAY_SLUG is the slug of the platform's steepness overlay. The studio
 * uses this single identifier wherever it branches on which surface overlay is
 * active, never the layer type or the display name.
 */
export const STEEPNESS_OVERLAY_SLUG = "steepness";

/**
 * SteepnessClass is the discrete five-band slope-angle classification the right-
 * click readout shows when the slope steepness overlay is active. The band
 * thresholds are the ones the platform's steepness overlay draws.
 */
export type SteepnessClass = "25-30" | "30-35" | "35-40" | "40-45" | "45+";

/**
 * STEEPNESS_THRESHOLDS are the degree breakpoints the right-click classifier
 * walks, the breakpoints of the platform's steepness overlay.
 */
export const STEEPNESS_THRESHOLDS = [25, 30, 35, 40, 45] as const;

/**
 * classifySteepness buckets a slope angle in degrees into its steepness band
 * label, or null when the slope is below the lowest threshold (the overlay
 * paints transparent there, so there's nothing to classify).
 *
 * A slope that is no number has no band and answers null: `NaN`, or what a caller the compiler
 * does not check hands over for a point with no slope. Every comparison with `NaN` is false, so
 * the first threshold is asked as what the slope reaches and never as what it falls short of,
 * or such a slope would fall through to the steepest band.
 *
 * @param slope The slope angle, in degrees.
 */
export const classifySteepness = (slope: number): SteepnessClass | null => {
  if (!(slope >= STEEPNESS_THRESHOLDS[0])) {
    return null;
  }
  if (slope < STEEPNESS_THRESHOLDS[1]) {
    return "25-30";
  }
  if (slope < STEEPNESS_THRESHOLDS[2]) {
    return "30-35";
  }
  if (slope < STEEPNESS_THRESHOLDS[3]) {
    return "35-40";
  }
  if (slope < STEEPNESS_THRESHOLDS[4]) {
    return "40-45";
  }

  return "45+";
};
