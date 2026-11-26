/**
 * Turning glyph markup into structured elements.
 *
 * An `IconProvider` answers markup (a string of SVG shapes) because that is the form every icon
 * set ships in and the form an icon set's build step produces. Rendering that string means
 * either injecting it as HTML or parsing it, and this module is the parsing half.
 *
 * Injection was the obvious alternative and is rejected on two counts. It puts an
 * `innerHTML` write in a published package, so a consumer who builds a provider from a
 * source they do not fully control (a CMS field, a theme download, a user upload) has an
 * XSS hole they never chose. And it is unnecessary: a glyph is a handful of shape elements and
 * geometry attributes, which is small enough to allowlist exactly.
 *
 * The parser is deliberately strict. Anything not on the allowlist is dropped rather than
 * escaped, so a `<script>`, an `onload=` or a `<foreignObject>` cannot survive it in any
 * form. A glyph that needed one of those was not a glyph.
 *
 * **Everything here is a function of its input.** Building DOM nodes from a glyph is the same
 * subject with the opposite portability, so `appendGlyph` lives in `compose/rules/glyphNode.ts`,
 * beside the facade that draws the pins, and `@mountaya/elements/icons` publishes the pure
 * parser alone. A second language reimplements this file and nothing of the other one, because
 * a platform's own SVG API is what answers it.
 */

/** The SVG shape elements a glyph may contain. */
const allowedTags = new Set(["circle", "ellipse", "line", "path", "polygon", "polyline", "rect"]);

/**
 * A group is CONSUMED rather than emitted, and its transform is folded onto its children.
 *
 * `<g>` is not a shape, so answering one would make this a tree and oblige every renderer to
 * walk it. Dropping it outright is worse: it loses the one thing a group carries that a shape
 * cannot recover, which is the transform placing artwork drawn in its own coordinate space
 * into the glyph's box. An icon set fitting 78-unit artwork into a 24-unit viewBox does it
 * with exactly this wrapper, and a parser that discards it draws the top-left corner of the
 * drawing at three times the size: a FRAGMENT rather than nothing, so nothing fails, every
 * gate counting shapes still passes, and the icon is visibly broken.
 *
 * Folding is a concatenation because that is already what SVG means: `transform="A B"` applies
 * the ancestor first, so an ancestor's transform followed by the child's own is the matrix the
 * browser would have computed from the nesting.
 */
const GROUP_TAG = "g";

/**
 * The document element, read through: a set exported as whole documents wraps each glyph in
 * one, and SVG draws what it holds. Its own `viewBox` is not applied, because the provider
 * states the box its markup is drawn in.
 */
const DOCUMENT_TAG = "svg";

/**
 * The attributes a glyph may carry, in the order the allowlists below are built from: geometry,
 * fill rules, a fill and a stroke that name no colour of their own ({@link GLYPH_PAINTS}), and
 * how a stroked line ends and turns ({@link attributeKeywords}), nothing else.
 */
const GLYPH_ATTRIBUTES = [
  "clip-rule",
  "cx",
  "cy",
  "d",
  "fill",
  "fill-rule",
  "height",
  "points",
  "r",
  "rx",
  "ry",
  "stroke",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "transform",
  "width",
  "x",
  "x1",
  "x2",
  "y",
  "y1",
  "y2",
] as const;

/**
 * GLYPH_PAINTS is every value a glyph's `fill` or `stroke` may state, lowercase: the current
 * colour and none.
 *
 * Both say how a shape is painted and neither says in what colour. A stroke set draws a dot as
 * a shape filled with the colour its strokes are drawn in (`fill="currentColor"`), and a fill
 * set draws an open shape with `fill="none"`. A stroke set whose dot must not be stroked as
 * well states `stroke="none"` on it: without it the dot inherits the provider's stroke and
 * draws a ring as wide as the stroke around it, a smudge where the set draws a dot. A colour, a
 * paint server (`url(...)`) and any other value are dropped with the attribute: the colour is
 * the provider's paint mode and the control's own.
 */
const GLYPH_PAINTS: readonly string[] = ["currentcolor", "none"];

/**
 * attributeKeywords is every value an attribute read as a keyword may state, lowercase, keyed by
 * the attribute: the two paints, and how a stroked line ends and turns.
 *
 * A cap and a join are the artwork's own drawing rather than the caller's choice, as a path's
 * geometry is. A renderer draws a set's lines round by default, and a shape whose artwork ends
 * a line square or turns a corner sharp states so on itself; without it the shape draws with
 * round ends and corners its artwork does not have. They are read by value all the same: SVG
 * spells each with a short list of keywords, and anything else is no cap and no join.
 */
const attributeKeywords: ReadonlyMap<string, readonly string[]> = new Map([
  ["fill", GLYPH_PAINTS],
  ["stroke", GLYPH_PAINTS],
  ["stroke-linecap", ["butt", "round", "square"]],
  ["stroke-linejoin", ["arcs", "bevel", "miter", "miter-clip", "round"]],
]);

/**
 * A miter limit as SVG writes one: a plain number, with no unit and no sign. One below 1 is an
 * error SVG ignores, so {@link keptValueOf} drops it as well.
 */
const miterLimitPattern = /^(?:\d+(?:\.\d*)?|\.\d+)$/;

/**
 * keptValueOf answers the value an allowed attribute is kept with, or `undefined` for a value
 * the glyph may not carry. An attribute read as a keyword is kept, trimmed, when its value is one
 * of its {@link attributeKeywords} in any case; a `stroke-miterlimit` when it is a number of at
 * least 1; and every other attribute as written.
 *
 * `icons/rules/paint.ts` reads a shape's own paint through it, so a value the parse would drop is
 * one the paint ignores too, whoever built the shape.
 */
export const keptValueOf = (name: string, value: string): string | undefined => {
  const keywords = attributeKeywords.get(name);
  if (keywords !== undefined) {
    const keyword = value.trim();

    return keywords.includes(keyword.toLowerCase()) ? keyword : undefined;
  }

  if (name === "stroke-miterlimit") {
    const limit = value.trim();

    return miterLimitPattern.test(limit) && Number(limit) >= 1 ? limit : undefined;
  }

  return value;
};

/**
 * The allowlist {@link parseGlyph} reads. Private, and a set of its own: the published
 * {@link allowedAttributes} is another object, so nothing outside this module widens what a
 * glyph may carry.
 */
const readAttributes: ReadonlySet<string> = new Set(GLYPH_ATTRIBUTES);

/**
 * allowedAttributes is every attribute a glyph may carry: geometry, fill rules, `fill` and
 * `stroke`, and a line's cap, join and miter limit, nothing else.
 *
 * No `style`, no `on*`, no `href`, no `xlink:*`. Presentation comes from the provider's
 * paint mode and the CSS around it, so a glyph carrying its own colours would fight the
 * control it sits in anyway. `fill` and `stroke` are read by their value: each is kept as
 * `currentColor` or `none`, in any case, and dropped for a colour, a paint server or anything
 * else. `stroke-linecap` and `stroke-linejoin` are kept as one of the keywords SVG spells them
 * with, and `stroke-miterlimit` as a number of at least 1. `stroke-width` is not on the list: the
 * weight is the provider's, so one glyph cannot draw heavier than the set it belongs to. A
 * renderer that draws a parsed glyph outside a page, where no colour is inherited, states the
 * colour `currentColor` resolves to on the element that holds the shapes.
 *
 * Published for a renderer that maps these names onto its own (a React renderer spells
 * `fill-rule` as `fillRule` and `stroke-linecap` as `strokeLinecap`) and has to cover every one. It is read-only, and it is a copy:
 * {@link parseGlyph} reads a set of its own, so writing to this one changes no glyph.
 */
export const allowedAttributes: ReadonlySet<string> = new Set(GLYPH_ATTRIBUTES);

/** GlyphElement is one shape of a parsed glyph: its tag, and the attributes it may carry. */
export interface GlyphElement {
  /** The shape's element name, lowercase: `path`, `circle`, `rect` and the like. */
  readonly tag: string;
  /** The shape's attributes, each a member of {@link allowedAttributes}, keyed lowercase. */
  readonly attributes: Readonly<Record<string, string>>;
}

/**
 * What a document holds that is no element: a comment and a CDATA section. Each is taken out
 * before the scan, to its end or to the end of the markup when it never closes, so a shape
 * written inside one is never read as a shape.
 */
const nonElementPattern = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g;

/**
 * What stands where a comment or a CDATA section was: one space. Taken out with nothing left
 * behind, the text on each side of it would join, and `<pa<!-- -->th>` would read as a `path`
 * the markup never wrote. A space ends the name it stands in, as the comment did.
 */
const NON_ELEMENT_STAND_IN = " ";

/**
 * Where a tag starts: `<`, a `/` when the tag closes an element, then the element's name.
 *
 * The `/` is what lets a closing tag be seen at all. It has to be: a group ends somewhere, and
 * a scan that read only opening tags would fold an ancestor's transform onto every shape after
 * it and never only onto the ones inside it.
 *
 * Sticky, like the attribute patterns below: each is tried at the one place the scan stands
 * and never slides along the markup, which is what keeps the scan to one pass.
 */
const tagStartPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/y;

/**
 * A run of the characters a name is written in. The name is the whole run, with its namespace
 * prefix when it has one, so `sodipodi:rx` is never the `rx` it ends in.
 */
const attributeNamePattern = /[a-zA-Z0-9_.:-]+/y;

/** What states a name's value: `=`, then the value in double or in single quotes. */
const attributeValuePattern = /\s*=\s*(?:"([^"]*)"|'([^']*)')/y;

/** attributesOf reads one tag's attribute list, keeping only what a glyph may carry. */
const attributesOf = (rawAttributes: string): Record<string, string> => {
  const attributes: Record<string, string> = {};
  let index = 0;

  while (index < rawAttributes.length) {
    attributeNamePattern.lastIndex = index;
    const name = attributeNamePattern.exec(rawAttributes)?.[0];
    if (name === undefined) {
      index += 1;
      continue;
    }

    // A name with no value is skipped whole: no name starts inside another one.
    index += name.length;
    attributeValuePattern.lastIndex = index;
    const stated = attributeValuePattern.exec(rawAttributes);
    if (stated === null) {
      continue;
    }

    index = attributeValuePattern.lastIndex;

    const value = stated[1] ?? stated[2];
    const allowed = name.toLowerCase();
    const kept =
      value !== undefined && readAttributes.has(allowed) ? keptValueOf(allowed, value) : undefined;
    if (kept !== undefined) {
      attributes[allowed] = kept;
    }
  }

  return attributes;
};

/** One tag of the markup, as the scan reads it. */
interface GlyphTag {
  /** Whether it is a closing tag: `</g>`. */
  readonly isClosing: boolean;
  /** Whether it opens an element that a later tag closes: neither closing nor self-closing. */
  readonly isOpen: boolean;
  /** The element's name, lowercase. */
  readonly name: string;
  /** The attribute list as written, unread. */
  readonly rawAttributes: string;
}

/** The markup's tags, and which tag closes each element the markup closes. */
interface GlyphScan {
  /**
   * The place in `tags` of the tag that closes an element, keyed by the place of the tag that
   * opens it. An element the markup never closes has no entry.
   */
  readonly closings: ReadonlyMap<number, number>;
  /** Every tag, in document order. */
  readonly tags: readonly GlyphTag[];
}

/**
 * tagEndOf finds the `>` that ends the tag whose attribute list starts at `from`, or answers
 * -1 for a tag the markup never ends.
 *
 * The list is read quote by quote, so a `>` inside a quoted value ends no tag, and a quote the
 * markup never closes ends none either.
 *
 * `read` holds a mark at each place a list was read from. What follows a place is the same
 * whichever tag reached it, and a tag that found its end is behind every tag read after it, so
 * a place already marked is one an earlier tag read from and found no end. The scan stops
 * there, which is what keeps a run of tags that never end to one pass over the markup.
 */
const tagEndOf = (markup: string, from: number, read: Uint8Array): number => {
  let index = from;

  while (index < markup.length && read[index] !== 1) {
    read[index] = 1;

    const character = markup[index];
    if (character === ">") {
      return index;
    }

    if (character !== '"' && character !== "'") {
      index += 1;
      continue;
    }

    const closing = markup.indexOf(character, index + 1);
    if (closing === -1) {
      return -1;
    }

    index = closing + 1;
  }

  return -1;
};

/**
 * tagsOf reads the markup's tags in one pass, and pairs each closing tag with the tag it
 * closes as it goes.
 *
 * A closing tag closes the nearest element of its own name still open, which is how nesting
 * reads: an element of that name opened inside another is closed first. Paired here, once, the
 * walk skips an element it drops without searching for where it ends.
 */
const tagsOf = (markup: string): GlyphScan => {
  const tags: GlyphTag[] = [];
  const closings = new Map<number, number>();
  // The open tags no closing tag has claimed yet, innermost last, by element name.
  const opened = new Map<string, number[]>();
  const read = new Uint8Array(markup.length);
  let at = markup.indexOf("<");

  while (at !== -1) {
    tagStartPattern.lastIndex = at;

    const [, closing = "", tag = ""] = tagStartPattern.exec(markup) ?? [];
    const listAt = at + 1 + closing.length + tag.length;
    const end = tag === "" ? -1 : tagEndOf(markup, listAt, read);

    if (end === -1) {
      // No tag starts here, or one the markup never ends does: the next `<` may start one.
      at = markup.indexOf("<", at + 1);
      continue;
    }

    const name = tag.toLowerCase();
    const isClosing = closing !== "";
    const isSelfClosing = end > listAt && markup[end - 1] === "/";
    const isOpen = !isClosing && !isSelfClosing;

    if (isOpen) {
      const open = opened.get(name);
      if (open === undefined) {
        opened.set(name, [tags.length]);
      } else {
        open.push(tags.length);
      }
    } else if (isClosing) {
      const from = opened.get(name)?.pop();
      if (from !== undefined) {
        closings.set(from, tags.length);
      }
    }

    tags.push({
      isClosing,
      isOpen,
      name,
      rawAttributes: markup.slice(listAt, isSelfClosing ? end - 1 : end),
    });
    at = markup.indexOf("<", end + 1);
  }

  return { closings, tags };
};

/** A group the walk stands inside: its transform, and the tag that ends it. */
interface OpenGroup {
  /** The place in the scan's tags of the tag that closes the group. */
  readonly closesAt: number;
  /** The group's own transform, or an empty string when it states none. */
  readonly transform: string;
}

/** Whether a group is closed by a tag after `from` and no later than `to`, in the scan's tags. */
const isClosedWithin = (group: OpenGroup | undefined, from: number, to: number): boolean =>
  group !== undefined && group.closesAt > from && group.closesAt <= to;

/**
 * parseGlyph reads markup into the shapes a renderer builds elements from, in document order.
 *
 * A shape is read at the top level, inside a group and inside an `svg` wrapper. Each keeps the
 * attributes on {@link allowedAttributes}, quoted either way, a `fill` or a `stroke` only as
 * `currentColor` or `none` and a cap, a join or a miter limit only as SVG spells one, and carries the transform of every group around it, outermost first. Everything else is
 * dropped: an attribute off the list, and an element that is neither a shape nor a group **with all
 * it holds**, up to the tag that closes it. SVG draws nothing inside a `defs`, a `clipPath` or a
 * `mask`, so a shape there is a clip or a pattern and never artwork. What a shape holds is dropped
 * the same way: a shape is no container, and SVG draws nothing inside one. An element the markup
 * never closes holds nothing, and is dropped alone: a group it never closes hands its transform
 * to no shape. A comment and a CDATA section hold no shape
 * either and read as the white space between two names, so one written inside a name splits it. A
 * tag the markup never ends (a quote left open, no `>`) is no tag. A `</g>` ends the group it is
 * paired with wherever the markup wrote it, inside an element that is dropped included, and ends no
 * other.
 *
 * Pure and synchronous, so it works identically in a browser, in a worker and on a server. A
 * `DOMParser` exists in neither of the last two, and a glyph is drawn wherever a sprite is
 * rasterized.
 *
 * The markup is read in one pass, whatever it holds: the time a glyph takes grows with its
 * length and no faster, since a provider may be built from a source its author does not
 * control.
 *
 * @param markup A glyph's inner SVG markup, as an icon provider's `markup` answers it.
 * @returns The shapes, or an empty list for markup that holds none. It never throws.
 */
export const parseGlyph = (markup: string): readonly GlyphElement[] => {
  const { closings, tags } = tagsOf(markup.replace(nonElementPattern, NON_ELEMENT_STAND_IN));
  const elements: GlyphElement[] = [];
  const groups: OpenGroup[] = [];

  // skipElement answers the place the scan resumes from after the element opened at `index`,
  // which is dropped with what it holds: the tag that closes it, or the tag itself when the
  // markup never closes it. A group opened before the element and closed inside it ends there,
  // so its transform reaches no shape after it.
  const skipElement = (index: number): number => {
    const end = closings.get(index) ?? index;
    while (isClosedWithin(groups.at(-1), index, end)) {
      groups.pop();
    }

    return end;
  };

  for (let index = 0; index < tags.length; index += 1) {
    const tag = tags[index];
    if (tag === undefined) {
      continue;
    }

    if (tag.name === GROUP_TAG) {
      // A closing tag ends the group it is paired with and no other: one paired with a group
      // that was dropped with its container, or with none, closes nothing the walk holds open.
      const closesAt = closings.get(index);
      if (tag.isClosing && groups.at(-1)?.closesAt === index) {
        groups.pop();
      } else if (tag.isOpen && closesAt !== undefined) {
        // A group the markup never closes holds nothing, as any element it never closes: it is
        // not stood inside, so its transform reaches no shape after it.
        groups.push({ closesAt, transform: attributesOf(tag.rawAttributes).transform ?? "" });
      }
      continue;
    }

    if (tag.isClosing || tag.name === DOCUMENT_TAG) {
      continue;
    }

    if (!allowedTags.has(tag.name)) {
      // The scan resumes after the tag that closes the element, so nothing it holds is read.
      index = skipElement(index);
      continue;
    }

    const attributes = attributesOf(tag.rawAttributes);
    const transform = [...groups.map((group) => group.transform), attributes.transform ?? ""]
      .filter((one) => one !== "")
      .join(" ");
    if (transform !== "") {
      attributes.transform = transform;
    }

    elements.push({ attributes, tag: tag.name });
    // A shape is no container: the scan resumes after the tag that closes it.
    index = skipElement(index);
  }

  return elements;
};
