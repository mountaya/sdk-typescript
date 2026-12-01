import { describe, expect, test } from "vite-plus/test";

import { lucideUiIconProvider } from "./lucideUi.gen.js";
import { allowedAttributes, parseGlyph } from "./parse.js";
import { UI_GLYPHS } from "./ui.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/**
 * writable states the published set as the object it is at run time, which a JavaScript caller
 * can still write to and the published type rules out.
 */
const writable = (set: ReadonlySet<string>): Set<string> => set as Set<string>;

describe("parseGlyph", () => {
  test("reads a self-closing path", () => {
    expect(parseGlyph('<path d="M5 12h14" />')).toEqual([
      { attributes: { d: "M5 12h14" }, tag: "path" },
    ]);
  });

  test("reads several shapes in order", () => {
    const parsed = parseGlyph('<circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" />');

    expect(parsed.map((element) => element.tag)).toEqual(["circle", "path"]);
  });

  test("parses every bundled control glyph into at least one shape", () => {
    // A glyph that parses to nothing renders an empty button, silently. This is the sweep
    // that catches a generator change producing markup this parser does not accept.
    for (const glyph of UI_GLYPHS) {
      const markup = lucideUiIconProvider.markup(glyph) ?? "";

      expect(parseGlyph(markup).length, glyph).toBeGreaterThan(0);
    }
  });

  describe("drops what is not a glyph", () => {
    test("a script element", () => {
      expect(parseGlyph('<script>alert(1)</script><path d="M5 12h14" />')).toEqual([
        { attributes: { d: "M5 12h14" }, tag: "path" },
      ]);
    });

    test("an event handler attribute", () => {
      // The attribute goes, the shape stays, so a tampered provider degrades to a plain
      // icon rather than to an execution.
      expect(parseGlyph('<path d="M5 12h14" onload="alert(1)" />')).toEqual([
        { attributes: { d: "M5 12h14" }, tag: "path" },
      ]);
    });

    test("an image element pointing somewhere", () => {
      expect(parseGlyph('<image href="https://example.invalid/pixel.gif" />')).toEqual([]);
    });

    test("a foreignObject wrapper", () => {
      expect(parseGlyph("<foreignObject><div>hi</div></foreignObject>")).toEqual([]);
    });

    test("a style attribute", () => {
      // Presentation is the provider's paint mode and the CSS around it. A glyph carrying
      // its own colours fights the control it sits in.
      expect(parseGlyph('<circle cx="1" cy="2" r="3" style="fill:red" />')).toEqual([
        { attributes: { cx: "1", cy: "2", r: "3" }, tag: "circle" },
      ]);
    });
  });

  describe("keeps a fill that names no colour of its own", () => {
    test("the current colour, which a stroke set states on a shape it draws filled", () => {
      // Lucide draws a dot as a small circle filled with the colour its strokes are drawn in.
      // Without the fill, a renderer strokes a ring where the set and the sprite draw a disc.
      expect(parseGlyph('<circle cx="7.5" cy="7.5" r=".5" fill="currentColor" />')).toEqual([
        { attributes: { cx: "7.5", cy: "7.5", fill: "currentColor", r: ".5" }, tag: "circle" },
      ]);
      expect(parseGlyph(`<circle r="1" FILL='CURRENTCOLOR' />`)).toEqual([
        { attributes: { fill: "CURRENTCOLOR", r: "1" }, tag: "circle" },
      ]);
    });

    test("none, which a fill set states on a shape it draws open", () => {
      expect(parseGlyph('<path d="M0 0" fill=" none " />')).toEqual([
        { attributes: { d: "M0 0", fill: "none" }, tag: "path" },
      ]);
    });

    test.each([
      ["a colour", "red"],
      ["a colour in hex", "#e9501e"],
      ["a paint server", "url(#gradient)"],
      ["a paint server elsewhere", "url(https://example.invalid/paint.svg#a)"],
      ["a keyword followed by a fallback", "currentColor url(#a)"],
      ["nothing", ""],
    ])("never %s", (_label, fill) => {
      // The colour is the provider's paint mode and the control's own, never the glyph's.
      expect(parseGlyph(`<circle r="1" fill="${fill}" />`)).toEqual([
        { attributes: { r: "1" }, tag: "circle" },
      ]);
    });

    test("in every glyph of the bundled sets that states one", () => {
      const filled = lucideUiIconProvider
        .names()
        .filter((name) => (lucideUiIconProvider.markup(name) ?? "").includes("fill="));

      expect(filled.length).toBeGreaterThan(0);
      for (const name of filled) {
        const markup = lucideUiIconProvider.markup(name) ?? "";
        const stated = markup.match(/fill="currentColor"/g)?.length ?? 0;
        const kept = parseGlyph(markup).filter(
          (shape) => shape.attributes.fill === "currentColor",
        ).length;

        expect(kept, name).toBe(stated);
      }
    });
  });

  describe("keeps a stroke that names no colour of its own", () => {
    test("none, which a stroke set states on a detail it draws filled and unstroked", () => {
      // The regression this exists for: an outline set draws the dot of an "i" as a filled
      // shape that must NOT take the set's stroke. Without `stroke="none"` the dot inherits
      // the provider's stroke and draws a ring as wide as that stroke around it, a smudge
      // nearly twice the size of the dot, and every gate counting shapes still passes.
      const dot =
        '<path d="M9 6.75a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" fill="currentColor" stroke="none" />';

      expect(parseGlyph(dot)).toEqual([
        {
          attributes: {
            d: "M9 6.75a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z",
            fill: "currentColor",
            stroke: "none",
          },
          tag: "path",
        },
      ]);
      expect(parseGlyph(`<circle r="1" STROKE=' NONE ' />`)).toEqual([
        { attributes: { r: "1", stroke: "NONE" }, tag: "circle" },
      ]);
    });

    test("the current colour, which a fill set states on a shape it draws open", () => {
      expect(parseGlyph('<path d="M0 0" fill="none" stroke="currentColor" />')).toEqual([
        { attributes: { d: "M0 0", fill: "none", stroke: "currentColor" }, tag: "path" },
      ]);
    });

    test.each([
      ["a colour", "red"],
      ["a colour in hex", "#e9501e"],
      ["a paint server", "url(#gradient)"],
      ["a paint server elsewhere", "url(https://example.invalid/paint.svg#a)"],
      ["a keyword followed by a fallback", "currentColor url(#a)"],
      ["nothing", ""],
    ])("never %s", (_label, stroke) => {
      // The colour is the provider's paint mode and the control's own, never the glyph's.
      expect(parseGlyph(`<circle r="1" stroke="${stroke}" />`)).toEqual([
        { attributes: { r: "1" }, tag: "circle" },
      ]);
    });

    test.each([
      ["a weight of its own", 'stroke-width="4"'],
      ["a stroke inside a style attribute", 'style="stroke:none"'],
    ])("never %s", (_label, attribute) => {
      // The weight is the provider's, so one glyph cannot draw heavier than its set.
      expect(parseGlyph(`<circle r="1" ${attribute} />`)).toEqual([
        { attributes: { r: "1" }, tag: "circle" },
      ]);
    });
  });

  describe("keeps how a line ends and turns, as SVG spells it", () => {
    test("a square end and a mitred corner, which a set draws on the shape that has them", () => {
      // The regression this exists for: a gauge drawn with square ends and sharp corners lost
      // both here, and the renderer's round default drew it with soft ends its artwork does not
      // have. Nothing failed, and the glyph still parsed to the same shapes.
      expect(
        parseGlyph(
          '<path d="M3 3h12" stroke-linecap="square" stroke-linejoin="miter" stroke-miterlimit="10" />',
        ),
      ).toEqual([
        {
          attributes: {
            d: "M3 3h12",
            "stroke-linecap": "square",
            "stroke-linejoin": "miter",
            "stroke-miterlimit": "10",
          },
          tag: "path",
        },
      ]);
    });

    test.each([
      ["stroke-linecap", ["butt", "round", "square"]],
      ["stroke-linejoin", ["arcs", "bevel", "miter", "miter-clip", "round"]],
      ["stroke-miterlimit", ["1", "1.0", "4", "10", "12.5"]],
    ] as const)("every value SVG spells a %s with", (attribute, values) => {
      for (const value of values) {
        expect(parseGlyph(`<line ${attribute}="${value}" />`), value).toEqual([
          { attributes: { [attribute]: value }, tag: "line" },
        ]);
      }
    });

    test("trimmed, in any case", () => {
      expect(parseGlyph(`<line STROKE-LINECAP=' Square ' stroke-linejoin=" MITER " />`)).toEqual([
        { attributes: { "stroke-linecap": "Square", "stroke-linejoin": "MITER" }, tag: "line" },
      ]);
    });

    test.each([
      ["a cap SVG has no name for", "stroke-linecap", "flat"],
      ["a join SVG has no name for", "stroke-linejoin", "sharp"],
      ["a cap given as a number", "stroke-linecap", "1"],
      ["a CSS-wide keyword", "stroke-linejoin", "inherit"],
      ["a paint server where a cap belongs", "stroke-linecap", "url(#a)"],
      ["a miter limit below 1", "stroke-miterlimit", "0.5"],
      ["a negative miter limit", "stroke-miterlimit", "-4"],
      ["a miter limit with a unit", "stroke-miterlimit", "10px"],
      ["a miter limit that is no number", "stroke-miterlimit", "ten"],
      ["nothing", "stroke-linecap", ""],
    ])("never %s", (_label, attribute, value) => {
      expect(parseGlyph(`<line x1="1" ${attribute}="${value}" />`)).toEqual([
        { attributes: { x1: "1" }, tag: "line" },
      ]);
    });
  });

  describe("folds a group's transform onto its children", () => {
    // The regression this exists for: an icon set fits 78-unit artwork into a 24-unit box with
    // a scaling <g>, and a parser that drops the group draws the top-left corner of the drawing
    // at three times the size. Every shape still parses, so a gate counting shapes passes and
    // the icon is visibly a fragment.
    test("a shape inside a group carries the group's transform", () => {
      expect(parseGlyph('<g transform="scale(0.26)"><path d="M5 12h14" /></g>')).toEqual([
        { attributes: { d: "M5 12h14", transform: "scale(0.26)" }, tag: "path" },
      ]);
    });

    test("the group itself is never a shape", () => {
      const parsed = parseGlyph('<g transform="scale(2)"><circle cx="1" cy="2" r="3" /></g>');

      expect(parsed.map((element) => element.tag)).toEqual(["circle"]);
    });

    test("the shape's own transform applies after its ancestor's", () => {
      // SVG reads `transform="A B"` as A then B, so the order here is the matrix the browser
      // would have computed from the nesting. Reversed, the child's translate would be scaled.
      expect(
        parseGlyph('<g transform="translate(2 2)"><path d="M0 0h1" transform="scale(3)" /></g>'),
      ).toEqual([
        { attributes: { d: "M0 0h1", transform: "translate(2 2) scale(3)" }, tag: "path" },
      ]);
    });

    test("nested groups compose outermost first", () => {
      expect(
        parseGlyph(
          '<g transform="translate(2 2)"><g transform="scale(3)"><path d="M0 0h1" /></g></g>',
        ),
      ).toEqual([
        { attributes: { d: "M0 0h1", transform: "translate(2 2) scale(3)" }, tag: "path" },
      ]);
    });

    test("a shape after the group closes carries nothing", () => {
      // The closing tag is the whole reason the scan reads one. Without it an ancestor's
      // transform would land on every shape that followed it rather than on the ones inside.
      const parsed = parseGlyph(
        '<g transform="scale(3)"><path d="M0 0h1" /></g><path d="M1 1h2" />',
      );

      expect(parsed).toEqual([
        { attributes: { d: "M0 0h1", transform: "scale(3)" }, tag: "path" },
        { attributes: { d: "M1 1h2" }, tag: "path" },
      ]);
    });

    test("a group with no transform adds none", () => {
      expect(parseGlyph('<g><path d="M5 12h14" /></g>')).toEqual([
        { attributes: { d: "M5 12h14" }, tag: "path" },
      ]);
    });

    test("a self-closing group opens no scope", () => {
      // It places nothing, so a shape after it is outside it. Treating it as open would
      // scale the rest of the glyph by a transform that applies to an empty group.
      expect(parseGlyph('<g transform="scale(3)" /><path d="M5 12h14" />')).toEqual([
        { attributes: { d: "M5 12h14" }, tag: "path" },
      ]);
    });

    test("a closing shape tag is not a second shape", () => {
      expect(parseGlyph('<path d="M5 12h14"></path>')).toEqual([
        { attributes: { d: "M5 12h14" }, tag: "path" },
      ]);
    });
  });

  test("is reentrant across calls", () => {
    // The patterns are module-level and sticky. Each read sets the place it starts from, so
    // one call leaves no position behind for the next.
    const markup = '<path d="M5 12h14" /><path d="M12 5v14" />';

    expect(parseGlyph(markup)).toEqual(parseGlyph(markup));
    expect(parseGlyph(markup)).toHaveLength(2);
  });

  describe("reads an attribute however it is quoted", () => {
    test("a single-quoted value", () => {
      // Valid SVG, and what several build steps write. Unread, the shape is emitted with no
      // geometry: a blank glyph and nothing thrown.
      expect(parseGlyph("<path d='M2 2h20'/>")).toEqual([
        { attributes: { d: "M2 2h20" }, tag: "path" },
      ]);
      expect(parseGlyph("<circle cx='12' cy=\"12\" r = '10' />")).toEqual([
        { attributes: { cx: "12", cy: "12", r: "10" }, tag: "circle" },
      ]);
    });

    test("a value that holds the other quote, or the character that ends a tag", () => {
      expect(parseGlyph(`<path id='a"b' d="M0 0h1" /><path id="a>b" d='M1 1h1' />`)).toEqual([
        { attributes: { d: "M0 0h1" }, tag: "path" },
        { attributes: { d: "M1 1h1" }, tag: "path" },
      ]);
    });

    test("never a namespaced attribute as the allowed name it ends in", () => {
      // An editor's own bookkeeping: `sodipodi:rx` is no radius of the shape.
      expect(parseGlyph('<rect width="4" height="4" sodipodi:rx="9" xlink:x="3" />')).toEqual([
        { attributes: { height: "4", width: "4" }, tag: "rect" },
      ]);
    });
  });

  describe("drops what a container that is no group holds", () => {
    test("a clip path inside defs, which SVG never draws", () => {
      // The clip's rect covers the whole box. Emitted as a shape, it paints the glyph solid.
      expect(
        parseGlyph(
          '<defs><clipPath id=\'a\'><rect width="24" height="24"/></clipPath></defs>' +
            "<path d='M2 2h20'/>",
        ),
      ).toEqual([{ attributes: { d: "M2 2h20" }, tag: "path" }]);
    });

    test.each(["mask", "symbol", "pattern", "marker", "clipPath", "foreignObject", "a"])(
      "a shape inside %s",
      (container) => {
        expect(
          parseGlyph(
            `<${container}><circle cx="1" cy="1" r="1" /></${container}><path d="M0 0" />`,
          ),
        ).toEqual([{ attributes: { d: "M0 0" }, tag: "path" }]);
      },
    );

    test("a shape inside a comment, or inside a CDATA section", () => {
      expect(
        parseGlyph(
          '<!-- <circle cx="1" cy="1" r="1" /> --><path d="M0 0" /><![CDATA[<rect width="1" />]]>',
        ),
      ).toEqual([{ attributes: { d: "M0 0" }, tag: "path" }]);
      // A comment nobody closed hides the rest, as it does in a browser.
      expect(parseGlyph('<path d="M0 0" /><!-- <path d="M1 1" />')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
      ]);
    });

    test("everything up to the tag that closes it, nested containers of its own name included", () => {
      expect(
        parseGlyph(
          '<defs><defs><rect width="1" /></defs><rect width="2" /></defs><path d="M0 0" />',
        ),
      ).toEqual([{ attributes: { d: "M0 0" }, tag: "path" }]);
    });

    test("a group inside it too, so its transform reaches no shape outside", () => {
      expect(
        parseGlyph(
          '<g transform="scale(2)"><defs><g transform="scale(9)"></g><rect width="1" /></defs>' +
            '<path d="M0 0" /></g>',
        ),
      ).toEqual([{ attributes: { d: "M0 0", transform: "scale(2)" }, tag: "path" }]);
      // Left open inside the container, the inner group takes the one `</g>` the markup writes,
      // so the outer group is never closed and holds nothing: neither transform reaches the path.
      expect(
        parseGlyph(
          '<g transform="scale(2)"><defs><g transform="scale(9)"><rect width="1" /></defs>' +
            '<path d="M0 0" /></g>',
        ),
      ).toEqual([{ attributes: { d: "M0 0" }, tag: "path" }]);
    });

    test("nothing of a container written self-closing, and a shape's own children", () => {
      expect(parseGlyph('<defs /><path d="M0 0"><title>Peak</title></path>')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
      ]);
    });

    test("a shape inside a shape, which SVG never draws", () => {
      // A shape is no container: what it holds describes or animates it. The shape after it
      // closes is the glyph's own.
      expect(
        parseGlyph(
          '<path d="M0 0"><circle cx="1" cy="1" r="1" /><path d="M9 9" /></path><rect width="2" />',
        ),
      ).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
        { attributes: { width: "2" }, tag: "rect" },
      ]);
      // A shape the markup never closes holds nothing, so the shape after it is read.
      expect(parseGlyph('<path d="M0 0"><circle cx="1" cy="1" r="1" />')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
        { attributes: { cx: "1", cy: "1", r: "1" }, tag: "circle" },
      ]);
    });

    test("nothing but the tag itself when the markup never closes it", () => {
      // An element with no closing tag holds nothing, so the shapes after it are the glyph's
      // own: an `img` written as HTML writes one hides no shape.
      expect(
        parseGlyph(
          '<path d="M0 0" /><img src="x" onerror="alert(1)"><circle cx="1" cy="2" r="3" />',
        ),
      ).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
        { attributes: { cx: "1", cy: "2", r: "3" }, tag: "circle" },
      ]);
    });
  });

  describe("gives a group the markup never closes no shape to hold", () => {
    test("its transform reaches no shape after it", () => {
      expect(parseGlyph('<g transform="translate(2 2)"><path d="M0 0" />')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
      ]);
    });

    test("a group closed inside it still holds its own shapes", () => {
      expect(
        parseGlyph(
          '<g transform="scale(2)"><g transform="rotate(5)"><path d="M0 0" /></g><circle r="1" />',
        ),
      ).toEqual([
        { attributes: { d: "M0 0", transform: "rotate(5)" }, tag: "path" },
        { attributes: { r: "1" }, tag: "circle" },
      ]);
    });

    test("a group opened and closed after it holds its own shapes, and no other", () => {
      expect(
        parseGlyph(
          '<g transform="scale(2)"><path d="M0 0" /><g transform="rotate(5)"><circle r="1" /></g><rect width="2" />',
        ),
      ).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
        { attributes: { r: "1", transform: "rotate(5)" }, tag: "circle" },
        { attributes: { width: "2" }, tag: "rect" },
      ]);
    });
  });

  describe("reads markup from anywhere in one pass", () => {
    // A provider is built from a source its author may not control, and a glyph is parsed on
    // the thread that draws it. Each case is seconds or minutes of work for a scan that reads
    // the rest of the markup again at every tag, and the suite's timeout fails it.
    const path = { attributes: { d: "M0 0" }, tag: "path" };

    test("a long run of elements it never closes", () => {
      expect(parseGlyph(`${"<a>".repeat(200_000)}<path d="M0 0" />`)).toEqual([path]);
    });

    test("a long run of tags it never ends, each on a quote left open", () => {
      expect(parseGlyph('<a "'.repeat(100_000))).toEqual([]);
      expect(parseGlyph(`<a '"`.repeat(100_000))).toEqual([]);
    });

    test("a tag that is one long name, and never ends", () => {
      expect(parseGlyph(`<path d="M0 0" /><${"a".repeat(100_000)}`)).toEqual([path]);
    });

    test("an attribute list that is one long name with no value", () => {
      expect(parseGlyph(`<path ${"a".repeat(100_000)} d="M0 0" />`)).toEqual([path]);
    });
  });

  describe("reads markup that is not well formed, tag by tag", () => {
    test("a tag that never ends is no tag, and the scan goes on from the next one", () => {
      // Read from `<a`, the last quote is left open, so `<a` starts no tag. The path does.
      expect(parseGlyph('<a "<path d="M0 0" />')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
      ]);
      expect(parseGlyph('<circle r="1" /><path d="M0 0')).toEqual([
        { attributes: { r: "1" }, tag: "circle" },
      ]);
    });

    test("a closing tag pairs with the nearest element of its name still open", () => {
      // The first `defs` is closed by the last `</defs>`, across a stray `</g>` and an element
      // of another name left open, so nothing between them is read.
      expect(
        parseGlyph(
          '</defs><defs><mask><defs><rect width="1" /></defs></g><rect width="2" /></defs>' +
            '<path d="M0 0" />',
        ),
      ).toEqual([{ attributes: { d: "M0 0" }, tag: "path" }]);
    });

    test("a comment inside a name splits it, and makes no shape of the two halves", () => {
      // A comment ends the name it stands in: `pa` is no shape, and nothing joins it to `th`.
      expect(parseGlyph('<pa<!-- -->th d="M0 0"/>')).toEqual([]);
      expect(parseGlyph('<<!-- -->path d="M0 0"/>')).toEqual([]);
      expect(parseGlyph('<pa<![CDATA[]]>th d="M0 0"/><circle r="1"/>')).toEqual([
        { attributes: { r: "1" }, tag: "circle" },
      ]);
      // Between two tags and between two attributes it is the white space it stands for.
      expect(parseGlyph('<path<!-- a -->d="M0 0"<!-- b -->/><!-- c --><circle r="1"/>')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
        { attributes: { r: "1" }, tag: "circle" },
      ]);
    });

    test("a group closed inside an element that is dropped ends there", () => {
      // The `</g>` closes the group, wherever the markup wrote it: its transform reaches no
      // shape after it.
      expect(parseGlyph('<g transform="scale(2)"><mask></g></mask><path d="M0 0"/>')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
      ]);
      // Closed inside a shape, which is dropped with what it holds the same way.
      expect(
        parseGlyph('<g transform="scale(2)"><path d="M1 1"></g></path><circle r="1"/>'),
      ).toEqual([
        { attributes: { d: "M1 1", transform: "scale(2)" }, tag: "path" },
        { attributes: { r: "1" }, tag: "circle" },
      ]);
      // The group around it stays open.
      expect(
        parseGlyph(
          '<g transform="rotate(9)"><g transform="scale(2)"><mask></g></mask><path d="M0 0"/></g>',
        ),
      ).toEqual([{ attributes: { d: "M0 0", transform: "rotate(9)" }, tag: "path" }]);
    });

    test("a group opened inside an element that is dropped closes no group outside it", () => {
      // The `</g>` pairs with the group the mask held, which was dropped with the mask.
      expect(
        parseGlyph('<g transform="rotate(9)"><mask><g></mask></g><path d="M0 0"/></g>'),
      ).toEqual([{ attributes: { d: "M0 0", transform: "rotate(9)" }, tag: "path" }]);
      // A closing tag with no group to close closes none either.
      expect(parseGlyph('<g transform="rotate(9)"></g></g><path d="M0 0"/>')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
      ]);
    });

    test("attributes written with nothing between them", () => {
      expect(parseGlyph(`<circle cx="1"cy='2'r="3"/>`)).toEqual([
        { attributes: { cx: "1", cy: "2", r: "3" }, tag: "circle" },
      ]);
    });

    test("a name whole, so one that starts with what no name starts with is no allowed name", () => {
      expect(parseGlyph('<rect width="4" 1:rx="9" -x="3" .y="2" 9d="M0 0" />')).toEqual([
        { attributes: { width: "4" }, tag: "rect" },
      ]);
    });
  });

  test("reads through an svg wrapper, whose shapes SVG draws", () => {
    // A set exported as whole documents. The wrapper's own viewBox is not applied: the
    // provider states the box its markup is drawn in.
    expect(parseGlyph('<svg viewBox="0 0 24 24"><path d="M5 12h14" /></svg>')).toEqual([
      { attributes: { d: "M5 12h14" }, tag: "path" },
    ]);
  });
});

describe("allowedAttributes", () => {
  test("is a set a reader cannot write to, by its type", () => {
    expectTrue<Equals<typeof allowedAttributes, ReadonlySet<string>>>();
    expect(allowedAttributes.has("d")).toBe(true);
    expect(allowedAttributes.has("style")).toBe(false);
  });

  test("names both paints, a line's cap, join and miter limit, and no stroke weight", () => {
    expect(allowedAttributes.has("fill")).toBe(true);
    expect(allowedAttributes.has("stroke")).toBe(true);
    expect(allowedAttributes.has("stroke-linecap")).toBe(true);
    expect(allowedAttributes.has("stroke-linejoin")).toBe(true);
    expect(allowedAttributes.has("stroke-miterlimit")).toBe(true);
    expect(allowedAttributes.has("stroke-width")).toBe(false);
  });

  test("is not the set the parser reads, so no caller widens what a glyph may carry", () => {
    const published = writable(allowedAttributes);

    published.add("style");
    try {
      expect(parseGlyph('<path d="M0 0" style="fill:red" />')).toEqual([
        { attributes: { d: "M0 0" }, tag: "path" },
      ]);
    } finally {
      published.delete("style");
    }
  });
});
