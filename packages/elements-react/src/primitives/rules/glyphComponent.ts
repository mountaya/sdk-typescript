import type { FC, SVGProps } from "react";

/**
 * The props a glyph COMPONENT accepts, for a table that holds components rather than names.
 *
 * Almost every glyph table should hold role NAMES: the data stays data and the drawing stays
 * in the component. A handful cannot, because something reads the entry AS a component rather
 * than rendering it: a profile dot seats one inside its disc, a switch row takes one for its
 * chip, a share row answers several destinations at once. Those tables need a type for what
 * they hold, and without one their only spelling is whatever concrete icon library the host
 * happens to install, which is exactly the coupling the glyph seam exists to remove.
 *
 * Deliberately the shape an icon library already publishes: every SVG attribute, plus `size`
 * and `title`. A host swapping its own table in writes no adapter, and Mountaya's own studio
 * names no licensed package for a props interface that has nothing licensed in it.
 */
export interface GlyphComponentProps extends SVGProps<SVGSVGElement> {
  /** Edge length in pixels. A string is accepted because SVG attributes admit one. */
  readonly size?: number | string | undefined;
  /**
   * The accessible name.
   *
   * Spelled `title` rather than `label` because that is what an icon library calls it, and this
   * type exists to match one. `<Glyph>` renders it as an `aria-label` with `role="img"`, which
   * names the element AND stops it being announced as an unlabelled graphic; an SVG `<title>`
   * does only the first.
   */
  readonly title?: string | undefined;
}

/**
 * GlyphComponent is one entry in a table of drawable glyphs.
 *
 * Every call that mints one mints a component IDENTITY, so such a table belongs at module
 * scope. Building one during a render hands React a new component type on every pass, which
 * remounts the glyph and everything beneath it rather than re-rendering it.
 */
export type GlyphComponent = FC<GlyphComponentProps>;
