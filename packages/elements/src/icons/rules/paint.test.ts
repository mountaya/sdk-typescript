import { describe, expect, it } from "vite-plus/test";

import { glyphPaint } from "./paint.js";
import { parseGlyph } from "./parse.js";

/**
 * What a shape is drawn with. Every claim here fails SILENTLY on screen: a stroke set drawn as
 * fills is a blob, a fill set drawn as strokes is nothing, and a dot drawn as a stroke a hundredth
 * of a unit long with butt caps is nothing either.
 */

const stroke = { paint: "stroke", strokeWidth: 2 } as const;
const fill = { paint: "fill", strokeWidth: 2 } as const;

/** shapeOf reads one shape from markup, as the parse answers it. */
const shapeOf = (markup: string) => {
  const [shape] = parseGlyph(markup);
  if (shape === undefined) {
    throw new Error(`the markup holds no shape: ${markup}`);
  }

  return shape;
};

describe("glyphPaint", () => {
  it("strokes a stroke set's shape in the current colour, with round ends, and fills nothing", () => {
    expect(glyphPaint(stroke, shapeOf('<path d="M5 12h14"/>'))).toEqual({
      fill: "none",
      fillRule: "nonzero",
      lineCap: "round",
      lineJoin: "round",
      miterLimit: 4,
      stroke: "current",
      strokeWidth: 2,
    });
  });

  it("fills a fill set's shape and strokes nothing, at the set's width all the same", () => {
    expect(
      glyphPaint({ paint: "fill", strokeWidth: 1.5 }, shapeOf('<path d="M0 0h1v1z"/>')),
    ).toEqual({
      fill: "current",
      fillRule: "nonzero",
      lineCap: "round",
      lineJoin: "round",
      miterLimit: 4,
      stroke: "none",
      strokeWidth: 1.5,
    });
  });

  it("answers the set's own paint for a shape that states nothing, or for none at all", () => {
    expect(glyphPaint(stroke)).toEqual(glyphPaint(stroke, shapeOf('<path d="M0 0"/>')));
    expect(glyphPaint(fill)).toEqual(glyphPaint(fill, shapeOf('<rect width="1"/>')));
  });

  it("lets a shape's own fill and stroke replace the set's, in any case", () => {
    const dot = glyphPaint(stroke, shapeOf('<circle r=".5" fill="CurrentColor" STROKE=" none "/>'));
    expect([dot.fill, dot.stroke]).toEqual(["current", "none"]);

    const outlined = glyphPaint(
      fill,
      shapeOf('<path d="M0 0h1" fill="none" stroke="currentColor"/>'),
    );
    expect([outlined.fill, outlined.stroke, outlined.strokeWidth]).toEqual(["none", "current", 2]);
  });

  it("lets a shape's cap, join, miter limit and fill rule replace the set's", () => {
    const square = glyphPaint(
      stroke,
      shapeOf(
        '<path d="M3 3h12" stroke-linecap="SQUARE" stroke-linejoin="miter" stroke-miterlimit="10" fill-rule="EvenOdd"/>',
      ),
    );

    expect(square).toMatchObject({
      fillRule: "evenodd",
      lineCap: "square",
      lineJoin: "miter",
      miterLimit: 10,
    });
  });

  it("ignores what the parse would drop, whoever built the shape", () => {
    // A shape built by hand rather than parsed: a colour, a cap SVG does not name, a miter limit
    // under 1 and a fill rule that is none of the two read as no statement at all.
    const built = {
      attributes: {
        fill: "#e9501e",
        "fill-rule": "inside",
        stroke: "url(#p)",
        "stroke-linecap": "flat",
        "stroke-miterlimit": "0.5",
        "stroke-width": "9",
      },
      tag: "path",
    };

    expect(glyphPaint(stroke, built)).toEqual(glyphPaint(stroke));
  });
});
