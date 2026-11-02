import {
  Glyph as ControlGlyph,
  type GlyphProps,
  useMountayaMarkerIcons,
} from "@mountaya/elements-react";

/**
 * MarkerGlyph draws one glyph from the MARKER seam: the family of things rather than roles.
 *
 * It stands beside {@link Glyph}'s ui seam and the control seam neither of them uses. A marker
 * names a thing an itinerary carries (a summit, a refuge, an activity's silhouette), chosen by
 * what the data says rather than by what a product looks like, so it is resolved from a table a
 * consumer supplies for their own vocabulary and not from the chrome's role set.
 *
 * `name` is a plain string rather than a `UiGlyph`, and that is the difference from its sibling:
 * the marker vocabulary is open, because a consumer's set may carry artwork for activities and
 * waypoints Mountaya has never heard of. The caller resolves the name (`activityMarkerIcon`
 * answers null for a slug the installed set has no artwork for), so a name reaching here is one
 * the provider has already been asked about.
 */
export const MarkerGlyph = (props: GlyphProps) => (
  <ControlGlyph {...props} icons={useMountayaMarkerIcons()} />
);
