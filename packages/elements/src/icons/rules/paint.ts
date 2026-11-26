/**
 * How the shapes of a glyph are painted.
 *
 * A set states how its glyphs are drawn, filled or stroked, and a shape may state its own fill,
 * stroke, cap, join and miter limit, which `parseGlyph` keeps. What a shape is then drawn
 * with is answered here once, so a control, a marker sprite, the cursor that previews one and a
 * pin on a map paint a glyph alike, and a renderer with no SVG of its own (a canvas, another
 * language's drawing API) strokes each shape from the same answer.
 *
 * The set's caps and joins are round under either paint. A stroke set draws with them, and a
 * fill set strokes only a shape that asks for a stroke of its own, which it draws at the set's
 * width and with the same round ends: a dot drawn as a stroke a hundredth of a unit long is a
 * dot only with round caps, and with butt caps it is nothing.
 */

import { type GlyphElement, keptValueOf } from "./parse.js";
import type { IconProvider } from "./provider.js";

/**
 * ShapePaint is how one shape of a glyph is drawn. `"current"` is the current colour: the colour
 * the surface draws its glyph in, which a page states as the CSS `color` of an element around the
 * shapes.
 */
export interface ShapePaint {
  /** What the shape's inside is filled with. */
  readonly fill: "current" | "none";
  /** How a fill reads which parts of a shape are inside it. */
  readonly fillRule: "evenodd" | "nonzero";
  /** How each end of a stroked line is drawn. */
  readonly lineCap: "butt" | "round" | "square";
  /** How a stroked line turns a corner. */
  readonly lineJoin: "arcs" | "bevel" | "miter" | "miter-clip" | "round";
  /** How far a miter join may reach, in stroke widths, before it is drawn bevelled instead. */
  readonly miterLimit: number;
  /** What the shape's outline is stroked with. */
  readonly stroke: "current" | "none";
  /** The stroke's width, in units of the set's view box. */
  readonly strokeWidth: number;
}

/** The cap and the join a set draws its lines with, under either paint. */
const SET_LINE_ENDS = "round";

/**
 * SET_MITER_LIMIT is the miter limit a shape that states none is drawn with: SVG's own, which no
 * set states. A platform's drawing API may default to another (CoreGraphics' is 10), so a renderer
 * states it rather than inheriting its platform's.
 */
const SET_MITER_LIMIT = 4;

/**
 * statedOf reads the value a shape states for an attribute the parse keeps by its value,
 * lowercase, or answers `undefined` where it states none or one the parse would drop, so a shape
 * built by hand is read as a parsed one is.
 */
const statedOf = (shape: GlyphElement | undefined, name: string): string | undefined => {
  const value = shape?.attributes[name];

  return value === undefined ? undefined : keptValueOf(name, value)?.toLowerCase();
};

/** colorOf reads a stated fill or stroke: `none`, or the current colour, the one other kept. */
const colorOf = (stated: string | undefined): ShapePaint["fill"] | undefined =>
  stated === undefined ? undefined : stated === "none" ? "none" : "current";

/**
 * glyphPaint answers how a shape of a set's glyph is drawn.
 *
 * A fill set fills each shape in the current colour and strokes none; a stroke set strokes each
 * shape in the current colour and fills none. Either draws a stroke at the set's width with round
 * caps and joins, at SVG's miter limit of 4, and fills by the nonzero rule. What the shape states
 * of its own replaces the set's for that shape alone: its fill and its stroke (`currentColor` or
 * `none`, in any case), its cap, its join, its miter limit and its fill rule. A value the parse
 * would drop is no statement, and a shape never states a width: the width is the set's.
 *
 * Left out, the shape is one that states nothing, so the answer is the set's own paint: what a
 * renderer may state once on the element that holds the shapes, leaving each shape's own
 * attributes to replace it where the shape states one.
 *
 * Pure: it reads the set's `paint` and `strokeWidth` and nothing else.
 *
 * @param set The glyph set the shape is drawn from.
 * @param shape The shape, as `parseGlyph` answers it.
 */
export const glyphPaint = (
  set: Pick<IconProvider, "paint" | "strokeWidth">,
  shape?: GlyphElement | undefined,
): ShapePaint => {
  const fills = set.paint === "fill";
  const miterLimit = statedOf(shape, "stroke-miterlimit");
  // The parse keeps a cap and a join only as a keyword SVG spells it with, which are the members
  // of `ShapePaint`'s, so the lowercase value is one of them.
  const lineCap = statedOf(shape, "stroke-linecap") as ShapePaint["lineCap"] | undefined;
  const lineJoin = statedOf(shape, "stroke-linejoin") as ShapePaint["lineJoin"] | undefined;

  return {
    fill: colorOf(statedOf(shape, "fill")) ?? (fills ? "current" : "none"),
    // The parse keeps a fill rule as written: one SVG does not name is no statement.
    fillRule:
      shape?.attributes["fill-rule"]?.trim().toLowerCase() === "evenodd" ? "evenodd" : "nonzero",
    lineCap: lineCap ?? SET_LINE_ENDS,
    lineJoin: lineJoin ?? SET_LINE_ENDS,
    miterLimit: miterLimit === undefined ? SET_MITER_LIMIT : Number(miterLimit),
    stroke: colorOf(statedOf(shape, "stroke")) ?? (fills ? "none" : "current"),
    strokeWidth: set.strokeWidth,
  };
};
