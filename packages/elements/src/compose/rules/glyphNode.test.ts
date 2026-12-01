// @vitest-environment happy-dom

import { describe, expect, it, vi } from "vite-plus/test";

import { glyphPaint } from "../../icons/rules/paint.js";
import { appendGlyph, paintAttributes } from "./glyphNode.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/** An empty `<svg>` of a document, to append a glyph's shapes to. */
const emptySvgIn = (owner: Document): SVGElement => owner.createElementNS(SVG_NAMESPACE, "svg");

describe("appendGlyph", () => {
  it("builds each shape in the SVG namespace, where a renderer draws it", () => {
    const svg = emptySvgIn(document);

    appendGlyph(svg, '<circle cx="12" cy="12" r="4" /><path d="M2 2 L22 22" />');

    const shapes = [...svg.children];
    expect(shapes.map((shape) => shape.localName)).toEqual(["circle", "path"]);
    // An element made with `createElement` carries the HTML namespace and renders nothing.
    expect(shapes.map((shape) => shape.namespaceURI)).toEqual([SVG_NAMESPACE, SVG_NAMESPACE]);
  });

  it("copies every attribute the parser keeps, as it is written", () => {
    const svg = emptySvgIn(document);

    appendGlyph(svg, '<rect x="3" y="4" width="18" height="16" rx="2" fill="none" />');

    const rect = svg.firstElementChild;
    expect(
      Object.fromEntries(
        (rect?.getAttributeNames() ?? []).map((name) => [name, rect?.getAttribute(name)]),
      ),
    ).toEqual({ fill: "none", height: "16", rx: "2", width: "18", x: "3", y: "4" });
  });

  it("appends the shapes in the order the markup states them, after what the svg holds", () => {
    const svg = emptySvgIn(document);
    svg.append(document.createElementNS(SVG_NAMESPACE, "title"));

    appendGlyph(svg, '<line x1="0" y1="0" x2="4" y2="4" /><polyline points="1,1 2,2" />');
    appendGlyph(svg, '<polygon points="0,0 4,0 4,4" />');

    expect([...svg.children].map((shape) => shape.localName)).toEqual([
      "title",
      "line",
      "polyline",
      "polygon",
    ]);
  });

  it("builds the shapes through the document the svg belongs to, and reads no global one", () => {
    const other = document.implementation.createHTMLDocument("another document");
    const svg = emptySvgIn(other);

    // A map drawn in a frame, or in a runtime with no page of its own, has no global document
    // that knows its nodes.
    vi.stubGlobal("document", undefined);
    try {
      appendGlyph(svg, '<circle cx="1" cy="1" r="1" />');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(svg.firstElementChild?.localName).toBe("circle");
    expect(svg.firstElementChild?.ownerDocument).toBe(other);
  });

  it.each([
    ["an empty string", ""],
    ["text with no element", "a marker"],
    ["an element the parser refuses", '<script>alert("x")</script>'],
    ["an element that runs a handler", '<image href="x" onerror="alert(1)" />'],
  ])("appends nothing for %s", (_what, markup) => {
    const svg = emptySvgIn(document);

    appendGlyph(svg, markup);

    expect(svg.childElementCount).toBe(0);
  });

  it("leaves out an attribute the parser does not keep, on a shape it does", () => {
    const svg = emptySvgIn(document);

    appendGlyph(svg, '<path d="M0 0" onclick="alert(1)" style="fill: red" />');

    expect(svg.firstElementChild?.getAttributeNames()).toEqual(["d"]);
  });
});

describe("paintAttributes", () => {
  const stroke = { paint: "stroke", strokeWidth: 2 } as const;
  const fill = { paint: "fill", strokeWidth: 2 } as const;

  it("writes a paint as SVG states it, the current colour as the caller names it", () => {
    expect(paintAttributes(glyphPaint(stroke), "currentColor")).toEqual({
      fill: "none",
      "fill-rule": "nonzero",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-miterlimit": "4",
      "stroke-width": "2",
    });
    expect(paintAttributes(glyphPaint(fill), "#ffffff")).toMatchObject({
      fill: "#ffffff",
      stroke: "none",
    });
  });
});
