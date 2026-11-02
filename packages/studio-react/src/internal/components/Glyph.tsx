import {
  Glyph as ControlSeamGlyph,
  type GlyphProps,
  useMountayaUiIcons,
} from "@mountaya/elements-react";

/**
 * Glyph draws one studio glyph, from the `uiIcons` seam rather than the control seam.
 *
 * Every glyph in this package goes through here, and the reason is a bug that does not announce
 * itself: the control set is a FILLED family and these surfaces are drawn from an OUTLINE
 * one. Reaching for the control `<Glyph>` directly compiles, renders, and draws a blob where
 * a menu icon belongs, so the wrapper exists to make the correct seam the shorter import,
 * and `boundary.test.ts` fails a file that reaches past it.
 *
 * It is a wrapper rather than a copy so there is one SVG, one parse memo and one allowlist:
 * the seam is the only thing that differs, and the drawing is not worth stating twice.
 */
export const Glyph = (props: GlyphProps) => (
  <ControlSeamGlyph {...props} icons={useMountayaUiIcons()} />
);

/**
 * ControlGlyph draws from the FILLED control set instead: the seam a map control reads, and
 * the seam anything else with no outline form reads with it.
 *
 * Bound here rather than imported straight from `@mountaya/elements-react` at the call site, so
 * the split is written down in ONE file: a control sits on a map and has to read as a solid
 * shape over terrain, a menu item sits beside text and has to weigh what the words weigh.
 * Painting one set through the other's provider does not fail (it draws a hairline silhouette
 * or a blob), so the only thing holding the split is which of these two a file imports, and
 * `boundary.test.ts` is what keeps both imports inside this directory.
 */
export const ControlGlyph = (props: GlyphProps) => <ControlSeamGlyph {...props} />;
