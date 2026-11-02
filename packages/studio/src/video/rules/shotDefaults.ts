/**
 * DEFAULT_SHOT_PITCH_DEG is the pitch, in degrees from straight down, a shot added by hand
 * starts at.
 *
 * With {@link DEFAULT_SHOT_ZOOM} it frames a balanced, mid-range view, so a keyframe, a hold or
 * an orbit added at the playhead lands somewhere sensible before its author refines it.
 */
export const DEFAULT_SHOT_PITCH_DEG = 60;

/** DEFAULT_SHOT_ZOOM is the zoom level a shot added by hand starts at. */
export const DEFAULT_SHOT_ZOOM = 13;

/** DEFAULT_HOLD_MS is how long, in milliseconds, a hold added by hand dwells before its author sets it. */
export const DEFAULT_HOLD_MS = 2_000;

/**
 * PREVIEW_PLAN_REFRESH_DEBOUNCE_MS is how long, in milliseconds, a recording preview waits after
 * an edit to its camera plan before it redraws from the new plan.
 *
 * A burst of edits (an agent landing several shots in one turn, a slider being dragged) is one
 * redraw once the edits settle: the preview's flight is torn down and rebuilt per redraw, and
 * rebuilding it for every intermediate plan keeps the map thrashing while the author is still
 * choosing.
 *
 * It is a rate a preview can redraw at, never a duration the product chose, so a surface keeps
 * it on the runtime's timer and not on the `Clock` seam.
 */
export const PREVIEW_PLAN_REFRESH_DEBOUNCE_MS = 250;
