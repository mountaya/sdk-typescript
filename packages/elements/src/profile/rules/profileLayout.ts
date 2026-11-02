/**
 * The box the elevation profile is drawn in, not the projections it is drawn with.
 *
 * The rest of this directory owns those: the 0..100 unit space, its insets, the elevation
 * domain a curve is fitted to. Nothing here restates them. What lives here is the frame around
 * the plot (the gutter the analysis bars' captions occupy, the inset their right edge stops
 * at, the height the unit space is stretched into) and the one map from a distance to a
 * position along it.
 *
 * It is here rather than in `@mountaya/elements-react` because two surfaces lay out against
 * these numbers and only one of them is the chart: the React elevation element draws the curve,
 * and the studio's analysis bars draw coloured bands underneath it that have to start and stop
 * on the same pixels. A constant two packages measure against is a rule, and a port writing its
 * own bar strip needs it before it has written a single widget.
 *
 * No colour lives here. The tint of the bars' cursor line is written in Mantine's custom
 * properties, so it names a design system, which this package's `boundary.test.ts` refuses
 * outright: geometry ports, and a tint expressed in somebody else's custom properties does not.
 * It lives in `@mountaya/studio-react`, the package that brings Mantine.
 */

/**
 * PROFILE_LABEL_COLUMN is the pixel gutter the analysis bars' captions occupy. It matches the
 * elevation element's own axis gutter (`--mtya-profile-axis-size`, restated in that element's
 * stylesheet because CSS cannot import a constant), so the bars' strips start exactly where the
 * curve does and a surface band sits under the stretch of route it describes. Widening one
 * without the other slides the two apart, and nothing renders wrong enough to notice, so
 * `elementTokens.test.ts` in `@mountaya/elements-react` holds this number against the token the
 * sheet declares. Sized so a four-digit metric elevation label ("2,600 m") and a two-word
 * caption ("Way type") each fit on one line.
 */
export const PROFILE_LABEL_COLUMN = 68;

/**
 * PROFILE_PLOT_RIGHT_INSET is the pixel inset at the right of the chart and the analysis
 * bars alike: breathing room so the curve's last sample and the final band do not run into
 * the panel's edge. Shared for the same reason as the gutter above: both plots have to end
 * on the same x or a band stops describing the stretch above it.
 */
export const PROFILE_PLOT_RIGHT_INSET = 12;

/**
 * PROFILE_CHART_HEIGHT is the plot's height in CSS pixels, handed to the elevation element
 * as its `height`. The curve is drawn in a stretched unit space rather than in pixels, so
 * this is the box that space is stretched into and nothing else reads it: a mark placed on
 * the curve is placed by percentage, so the waypoint overlay does not read it. A starting value
 * tuned visually by the caller.
 */
export const PROFILE_CHART_HEIGHT = 80;

/**
 * distanceToFraction maps a cumulative distance (km) to its fraction along the profile's
 * full distance, clamped to [0, 1] so a value at (or just past) the curve's extent still
 * resolves inside the plot rather than off its edge. A non-positive total collapses to 0.
 * The analysis bars' cells and their synced cursor line both call it, so a band and the line
 * at the same distance land on the same x fraction the curve is drawn against.
 */
export const distanceToFraction = (km: number, totalKm: number): number =>
  totalKm > 0 ? Math.min(1, Math.max(0, km / totalKm)) : 0;
