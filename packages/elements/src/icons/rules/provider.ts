/**
 * Marker glyphs.
 *
 * A marker is a coloured pin with a glyph in it, and the glyph is the one part of this
 * package that is a licensed *asset* rather than code. Mountaya's own studio uses the
 * Nucleo Core family, whose licence does not permit redistributing derived path data, so
 * a published package cannot contain it, and this package does not.
 *
 * Instead the glyph set is a seam. The default is Lucide (ISC, redistributable, bundled),
 * and a consumer who holds a Nucleo licence can supply that set instead and get pixel
 * parity with the studio.
 *
 * The seam carries a **paint mode**, and that field is the reason this is an interface
 * rather than a bare `Record<string, string>`. Nucleo glyphs are filled shapes with no
 * fill of their own, painted by the caller. Lucide glyphs are the opposite: open strokes
 * with `fill="none"`. Applying Nucleo's fill treatment to a Lucide glyph paints nothing
 * at all, and the failure is a blank marker rather than an error: the kind of bug that
 * survives review because nothing throws.
 */

import { MountayaElementsError } from "../../errors/rules/errors.js";

/** How the renderer must paint a provider's glyphs to make them visible. */
export type GlyphPaint = "fill" | "stroke";

/**
 * IconProvider is a glyph set a renderer draws from: the glyphs it carries, and how they are
 * painted. {@link createIconProvider} builds one from a table of markup.
 */
export interface IconProvider {
  /** Identifies the set in diagnostics and in the sprite image ids. */
  readonly name: string;
  /**
   * Whether the caller paints these glyphs by filling their shapes or by stroking their
   * outlines. Getting this wrong renders nothing, silently.
   */
  readonly paint: GlyphPaint;
  /** Stroke width in viewBox units. Meaningful only when `paint` is "stroke". */
  readonly strokeWidth: number;
  /** The square viewBox the markup is authored against. */
  readonly viewBox: number;
  /** Whether this set can draw the named glyph. */
  has(glyph: string): boolean;
  /** The inner SVG markup for a glyph, or undefined when the set has no such glyph. */
  markup(glyph: string): string | undefined;
  /** Every glyph name this set can draw, sorted. */
  names(): readonly string[];
}

/** The paint modes a set states, as a refusal lists them. */
const GLYPH_PAINTS: readonly GlyphPaint[] = ["fill", "stroke"];

/** The stroke width of a set that states none, in viewBox units: Lucide's. */
const DEFAULT_STROKE_WIDTH = 2;

/** The viewBox of a set that states none: the grid Nucleo and Lucide both author against. */
const DEFAULT_VIEW_BOX = 24;

/**
 * shown writes a refused value as a message quotes it: a string in quotes, a table or a function
 * by its kind, anything else as it prints.
 *
 * The value is `unknown` because it was refused: a JavaScript caller, or a set read from a
 * file, hands in what the option's type rules out.
 */
const shown = (value: unknown): string => {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (typeof value === "function") {
    return "a function";
  }

  if (typeof value === "object" && value !== null) {
    return Array.isArray(value) ? "an array" : "an object";
  }

  return String(value);
};

/**
 * tableFrom reads a set's glyph table, refusing one a renderer could not draw from.
 *
 * @throws {MountayaElementsError} When `markup` is no object keyed by glyph name, or holds a
 * glyph whose markup is no string.
 */
const tableFrom = (markup: Readonly<Record<string, string>>): Readonly<Record<string, string>> => {
  if (typeof markup !== "object" || markup === null || Array.isArray(markup)) {
    throw new MountayaElementsError(
      `createIconProvider: markup is ${shown(markup)}; pass an object that maps each glyph ` +
        "name to its inner SVG markup.",
    );
  }

  for (const [glyph, inner] of Object.entries(markup)) {
    if (typeof inner !== "string") {
      throw new MountayaElementsError(
        `createIconProvider: markup[${JSON.stringify(glyph)}] is ${shown(inner)}; pass the ` +
          "glyph's inner SVG markup as a string.",
      );
    }
  }

  return markup;
};

/**
 * isDrawableViewBox says whether a number is the side of a view box a glyph can be drawn in: a
 * finite number above 0. Any other side scales every glyph to nothing.
 *
 * It is the one statement of the bound. {@link createIconProvider} holds the set it builds to
 * it, and a renderer handed a set it did not build holds that set to it too.
 */
export const isDrawableViewBox = (viewBox: number): boolean =>
  typeof viewBox === "number" && Number.isFinite(viewBox) && viewBox > 0;

/**
 * isDrawableStrokeWidth says whether a number is a stroke width a set of the given paint can be
 * drawn with: a finite number, above 0 under `stroke`, where a stroke of no width draws nothing,
 * and 0 or above under `fill`, where the width is never read.
 *
 * It is the one statement of the bound, as {@link isDrawableViewBox} is of the view box's.
 */
export const isDrawableStrokeWidth = (strokeWidth: number, paint: GlyphPaint): boolean =>
  typeof strokeWidth === "number" &&
  Number.isFinite(strokeWidth) &&
  (paint === "stroke" ? strokeWidth > 0 : strokeWidth >= 0);

/**
 * strokeWidthRange words the range {@link isDrawableStrokeWidth} holds a width to under a paint,
 * as a refusal states it: the one the paint asks for and no more.
 */
export const strokeWidthRange = (paint: GlyphPaint): string =>
  paint === "stroke" ? "above 0" : "0 or above";

/**
 * GlyphFit is where a glyph is drawn inside a marker's square canvas, as the two parts of an SVG
 * transform: `translate(offset offset) scale(scale)`.
 */
interface GlyphFit {
  /** How far the glyph's square starts from the canvas's left and top edges, in canvas pixels. */
  readonly offset: number;
  /** How many canvas pixels one unit of the set's view box is drawn as. */
  readonly scale: number;
}

/**
 * fitGlyph answers where a marker draws its glyph: the set's view box, scaled to the square at
 * the canvas's centre whose side is half the canvas's.
 *
 * Half the canvas leaves the disc's border and a margin around every glyph. The view box is
 * scaled to it, so a set drawn on a 16 unit grid and one drawn on a 48 unit grid fill the same
 * square, and a stroke width stated in view box units scales with its glyph.
 *
 * It is the one statement of the fit: the marker sprite and the cursor that previews it both
 * read it, so the cursor is the marker the click lands, for every set.
 *
 * @param canvasPx The side of the marker's square canvas, in pixels.
 * @param viewBox The side of the set's square view box, in its own units.
 */
export const fitGlyph = (canvasPx: number, viewBox: number): GlyphFit => {
  const glyphPx = canvasPx / 2;

  return { offset: (canvasPx - glyphPx) / 2, scale: glyphPx / viewBox };
};

/**
 * strokeWidthFrom reads a set's stroke width, refusing one no renderer can stroke with.
 *
 * @throws {MountayaElementsError} When the width is not a finite number, is negative, or is 0
 * under `stroke`, where a stroke of no width draws nothing.
 */
const strokeWidthFrom = (strokeWidth: number | undefined, paint: GlyphPaint): number => {
  if (strokeWidth === undefined) {
    return DEFAULT_STROKE_WIDTH;
  }

  if (!isDrawableStrokeWidth(strokeWidth, paint)) {
    throw new MountayaElementsError(
      `createIconProvider: strokeWidth is ${shown(strokeWidth)}; pass a number of viewBox ` +
        `units that is ${strokeWidthRange(paint)}, or omit it for ${DEFAULT_STROKE_WIDTH}.`,
    );
  }

  return strokeWidth;
};

/**
 * viewBoxFrom reads the side of a set's square viewBox, refusing a box no glyph fits in.
 *
 * @throws {MountayaElementsError} When the side is not a finite number above 0.
 */
const viewBoxFrom = (viewBox: number | undefined): number => {
  if (viewBox === undefined) {
    return DEFAULT_VIEW_BOX;
  }

  if (!isDrawableViewBox(viewBox)) {
    throw new MountayaElementsError(
      `createIconProvider: viewBox is ${shown(viewBox)}; pass the side of the square the ` +
        `markup is drawn in, a number above 0, or omit it for ${DEFAULT_VIEW_BOX}.`,
    );
  }

  return viewBox;
};

/** IconProviderOptions is the glyph set {@link createIconProvider} builds a provider from. */
export interface IconProviderOptions {
  /** Identifies the set in diagnostics. Never empty. */
  readonly name: string;
  /** Whether a renderer fills the glyphs' shapes or strokes their outlines. */
  readonly paint: GlyphPaint;
  /** The inner SVG markup of each glyph, keyed by glyph name. */
  readonly markup: Readonly<Record<string, string>>;
  /**
   * The stroke width, in viewBox units. Read only when `paint` is `"stroke"`.
   *
   * @default 2
   */
  readonly strokeWidth?: number | undefined;
  /**
   * The side of the square viewBox the markup is drawn in.
   *
   * @default 24
   */
  readonly viewBox?: number | undefined;
}

/**
 * createIconProvider builds a provider from a glyph table.
 *
 * This is how a Nucleo licensee supplies their own set:
 *
 * ```ts
 * import { MARKER_ICON_MARKUP } from "./my-licensed-nucleo-glyphs";
 *
 * const nucleo = createIconProvider({
 *   name: "nucleo",
 *   paint: "fill",
 *   markup: MARKER_ICON_MARKUP,
 * });
 * ```
 *
 * The path data stays in the consumer's own tree, where their licence covers it. Nothing
 * about it enters this package.
 *
 * Every option is read once, here, so a set that cannot be drawn fails where it is declared
 * and never as a blank marker on a map.
 *
 * @throws {MountayaElementsError} When `options` is no object, `name` is empty or no string,
 * `paint` is neither `"fill"` nor `"stroke"`, `markup` is no object of strings, `viewBox` is not
 * a finite number above 0, or `strokeWidth` is not a finite number: above 0 under `"stroke"`,
 * 0 or above under `"fill"`. The message names the option and the value it held.
 */
export const createIconProvider = (options: IconProviderOptions): IconProvider => {
  if (typeof options !== "object" || options === null) {
    throw new MountayaElementsError(
      `createIconProvider: options is ${shown(options)}; pass an object that states the set's ` +
        "name, its paint and its markup.",
    );
  }

  const { name, paint } = options;

  if (typeof name !== "string" || name === "") {
    throw new MountayaElementsError(
      `createIconProvider: name is ${shown(name)}; pass the name the set is known by in ` +
        "diagnostics.",
    );
  }

  if (!GLYPH_PAINTS.includes(paint)) {
    throw new MountayaElementsError(
      `createIconProvider: paint is ${shown(paint)}; pass "fill" or "stroke", whichever the ` +
        `markup of "${name}" is drawn for.`,
    );
  }

  const table = tableFrom(options.markup);
  const sorted = Object.keys(table).sort();

  return {
    has: (glyph) => Object.hasOwn(table, glyph),
    markup: (glyph) => (Object.hasOwn(table, glyph) ? table[glyph] : undefined),
    name,
    names: () => sorted,
    paint,
    strokeWidth: strokeWidthFrom(options.strokeWidth, paint),
    viewBox: viewBoxFrom(options.viewBox),
  };
};

/**
 * fallbackProvider chains providers, taking each glyph from the first set that has it.
 *
 * The obvious use is a partial licensed set over the bundled one. It is deliberately NOT
 * the default composition, because mixing a fill set with a stroke set inside one map
 * would need per-glyph paint modes, and a marker row where some glyphs are hairlines and
 * others are solid looks like a rendering bug rather than a design.
 *
 * So the paint mode comes from the FIRST provider, and chaining sets whose paint modes
 * differ throws rather than producing that. Chain within a paint mode; switch sets
 * wholesale across one.
 *
 * The viewBox and the stroke width come from the first provider too, and every glyph of the
 * chain is drawn with them. A set drawn on another grid would be placed at the wrong scale, and
 * a stroke set drawn for another width at the wrong weight, so each of those chains throws as
 * well. A fill set's stroke width is never read, and is never compared.
 *
 * Every member is read once, here, so a chain that cannot be drawn fails where it is declared.
 * A member that is no object is what a conditional leaves in a JavaScript call
 * (`fallbackProvider(licensed, extra ?? undefined)`), and it is refused by its position.
 *
 * @throws {MountayaElementsError} When a member of the chain is no object, with its position in
 * the message, or when a later provider differs from the first in `paint`, in `viewBox`, or in
 * `strokeWidth` under `"stroke"`, with both sets and both values in the message.
 */
export const fallbackProvider = (
  primary: IconProvider,
  ...rest: readonly IconProvider[]
): IconProvider => {
  const chain = [primary, ...rest];

  for (const [index, member] of chain.entries()) {
    if (typeof member !== "object" || member === null) {
      throw new MountayaElementsError(
        `fallbackProvider: the provider at position ${index + 1} of the chain is ` +
          `${shown(member)}; pass an icon provider at each position, or leave that one out.`,
      );
    }
  }

  for (const other of rest) {
    if (other.paint !== primary.paint) {
      throw new MountayaElementsError(
        `Cannot chain icon provider "${other.name}" (paint: ${other.paint}) after ` +
          `"${primary.name}" (paint: ${primary.paint}). A chain paints every glyph the ` +
          "same way, so mixing fill and stroke sets would render one of them wrong. " +
          "Use one set per map, or convert the odd one out.",
      );
    }

    if (other.viewBox !== primary.viewBox) {
      throw new MountayaElementsError(
        `Cannot chain icon provider "${other.name}" (viewBox: ${other.viewBox}) after ` +
          `"${primary.name}" (viewBox: ${primary.viewBox}). A chain draws every glyph in the ` +
          "first set's box, so a glyph drawn on another grid would be placed at the wrong " +
          "scale. Redraw one set on the other's grid, or use one set per map.",
      );
    }

    if (primary.paint === "stroke" && other.strokeWidth !== primary.strokeWidth) {
      throw new MountayaElementsError(
        `Cannot chain icon provider "${other.name}" (strokeWidth: ${other.strokeWidth}) after ` +
          `"${primary.name}" (strokeWidth: ${primary.strokeWidth}). A chain strokes every ` +
          "glyph at the first set's width, so a set drawn for another width would be painted " +
          "at the wrong weight. Create both sets with one strokeWidth, or use one set per map.",
      );
    }
  }

  return {
    has: (glyph) => chain.some((p) => p.has(glyph)),
    markup: (glyph) => chain.find((p) => p.has(glyph))?.markup(glyph),
    name: chain.map((p) => p.name).join("+"),
    names: () => [...new Set(chain.flatMap((p) => p.names()))].sort(),
    paint: primary.paint,
    strokeWidth: primary.strokeWidth,
    viewBox: primary.viewBox,
  };
};
