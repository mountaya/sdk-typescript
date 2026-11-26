import type { ShapePaint } from "../../icons/rules/paint.js";
import { parseGlyph } from "../../icons/rules/parse.js";

/**
 * Building parsed glyph shapes into a live SVG element.
 *
 * The DOM half of the glyph pipeline, and it is a module of its own because it is the half
 * that does not travel. `icons/rules/parse.ts` turns markup into structured shapes and is a
 * function of its input, which is what a Dart, Swift or Kotlin port reimplements; this takes
 * those shapes and asks a document to make nodes out of them, which no port reimplements
 * because each platform's own SVG API is the answer there.
 *
 * It lives under `compose/` rather than under `icons/` for that reason alone: `compose` is the
 * facade's tree and is reachable only from the package root, where the renderer already is,
 * while `@mountaya/elements/icons` is an entry a consumer takes precisely because it costs
 * nothing that needs a browser.
 */

/**
 * appendGlyph builds the parsed shapes into an existing SVG element.
 *
 * `createElementNS` with the SVG namespace, not `innerHTML`: an element created in the HTML
 * namespace looks right in the inspector and renders as nothing. The parse is what keeps the
 * markup safe to build at all (see the allowlist it enforces).
 *
 * @param svg The element the shapes are appended to, in the document that owns it.
 * @param markup The glyph's markup, as an icon provider answers it.
 */
export const appendGlyph = (svg: SVGElement, markup: string): void => {
  for (const element of parseGlyph(markup)) {
    const node = svg.ownerDocument.createElementNS("http://www.w3.org/2000/svg", element.tag);
    for (const [name, value] of Object.entries(element.attributes)) {
      node.setAttribute(name, value);
    }
    svg.append(node);
  }
};

/**
 * paintAttributes writes a paint as the SVG attributes that state it, `"current"` as the colour
 * the caller names for it.
 *
 * The one spelling every SVG this package writes a glyph's paint in: the marker sprite, the
 * placement cursor, a pin's glyph and the profile's follow pin. It lives on this side of the
 * pipeline because it is SVG's spelling: a renderer with no SVG paints from the rule's answer.
 *
 * @param paint The paint, as `glyphPaint` answers it.
 * @param current What `"current"` is written as: `currentColor` where the element inherits its
 * colour, or the colour itself where the caller states it.
 */
export const paintAttributes = (
  paint: ShapePaint,
  current: string,
): Readonly<Record<string, string>> => ({
  fill: paint.fill === "current" ? current : "none",
  stroke: paint.stroke === "current" ? current : "none",
  "stroke-width": String(paint.strokeWidth),
  "stroke-linecap": paint.lineCap,
  "stroke-linejoin": paint.lineJoin,
  "stroke-miterlimit": String(paint.miterLimit),
  "fill-rule": paint.fillRule,
});
