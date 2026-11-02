import { MountayaElementsError } from "../../errors/rules/errors.js";
import { parseGlyph } from "../../icons/rules/parse.js";
import { fitGlyph, type IconProvider } from "../../icons/rules/provider.js";

/**
 * The waypoint draft, drawn as a cursor.
 *
 * A placement cursor that IS the marker it will land is the whole point: the click reads as a
 * continuation rather than a snap, because nothing about the shape changes when the sprite
 * takes over. That only holds if the two are drawn from one glyph table, which is why the
 * provider arrives as a parameter: the markup belongs to whoever licensed it, and this module
 * never sees a path.
 */

/**
 * WAYPOINT_CURSOR_RING_INSET is the pixel distance the ring outline pulls in from the canvas
 * edge, matching the marker sprite's own `stroke-width="3"` so the two ring radii agree. At a
 * 48-pixel canvas it resolves to `r = 21`, which is what the sprite draws.
 */
const WAYPOINT_CURSOR_RING_INSET = 3;

/**
 * WAYPOINT_CURSOR_FALLBACK_ICON names the glyph the cursor falls back to when the provider has
 * no glyph under the requested name: a vocabulary that widened server-side before it reached
 * the client, a name an agent invented. `map-pin` is the universal default, so the cursor never
 * paints blank.
 */
const WAYPOINT_CURSOR_FALLBACK_ICON = "map-pin";

/**
 * WaypointCursorInput names what the cursor draws: the draft's icon and colour, the glyph set
 * to draw the icon from, and the canvas size in CSS pixels.
 *
 * `size` is stated rather than assumed because it has to equal the marker sprite's own size for
 * the cursor to be a preview rather than an approximation, and only the caller rendering the
 * sprite knows that number.
 */
export interface WaypointCursorInput {
  readonly color: string;
  readonly icon: string;
  readonly provider: IconProvider;
  readonly size: number;
}

/**
 * WaypointSvgNode is one element of the cursor's drawing: its tag, its attributes in the order
 * they are written, and its children when it is a container.
 *
 * A shape carries no `children` at all, which is what tells it from an empty group.
 */
export interface WaypointSvgNode {
  readonly attributes: Readonly<Record<string, string>>;
  readonly children?: readonly WaypointSvgNode[] | undefined;
  readonly tag: string;
}

/**
 * SVG_NAMESPACE is the namespace of SVG: what the cursor's document declares on its root, and
 * what a DOM cursor creates each element in to render at all. Stated here alone, so the two
 * outputs of one drawing cannot name two.
 */
export const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/**
 * WAYPOINT_CURSOR_SIZE_FLOOR is the canvas size, in CSS pixels, a cursor has to be above: twice
 * {@link WAYPOINT_CURSOR_RING_INSET}, where the ring's radius reaches zero.
 */
const WAYPOINT_CURSOR_SIZE_FLOOR = 2 * WAYPOINT_CURSOR_RING_INSET;

/**
 * sizeFrom reads the canvas size a caller states, refusing one that draws no ring.
 *
 * @throws {MountayaElementsError} When `size` is not a finite number above
 * {@link WAYPOINT_CURSOR_SIZE_FLOOR}. `NaN`, a negative and `Infinity` reach the canvas, its view
 * box and its centring as text a browser drops, and a size at the floor or under it gives the
 * ring a radius of zero or less, which a browser does not draw. Either way the cursor would
 * paint less than a marker while reading as configured.
 */
const sizeFrom = (subject: string, size: number): number => {
  if (!Number.isFinite(size) || size <= WAYPOINT_CURSOR_SIZE_FLOOR) {
    throw new MountayaElementsError(
      `${subject}: size is ${String(size)}; pass the marker sprite's size in CSS pixels, a finite number above ${WAYPOINT_CURSOR_SIZE_FLOOR}.`,
    );
  }

  return size;
};

/**
 * describeWaypointSvg answers the waypoint draft preview as a tree of SVG elements: a circle
 * filled in the draft colour with a white border, and the glyph centred on top in white.
 *
 * It is the one body both visible cursors draw. {@link renderWaypointSvg} writes it as text for a
 * data URL, and a DOM cursor builds each node with `createElementNS` and `setAttribute`, so the
 * two cannot drift and neither assembles markup from a value it was handed.
 *
 * Nothing supplied is trusted as markup. The colour is an attribute value and nothing else. The
 * provider's markup is read through {@link parseGlyph}, which keeps shapes and geometry
 * attributes and drops every other tag and attribute, a `<script>` and an `onerror` included.
 *
 * The glyph is painted the way its provider says it is painted, filled or stroked: a stroke set
 * drawn as fills is a solid blob, a fill set drawn as strokes is invisible, and neither failure
 * says which one happened. The current colour is white under both, so a shape the glyph fills
 * with `currentColor` is white too.
 *
 * @param subject The published name a refusal is reported under. Defaults to this function's.
 * @throws {MountayaElementsError} When `size` is not a finite number above 6, twice the ring's
 * inset: the ring of a smaller canvas has no radius.
 */
export const describeWaypointSvg = (
  { color, icon, provider, size: stated }: WaypointCursorInput,
  subject = "describeWaypointSvg",
): WaypointSvgNode => {
  const size = sizeFrom(subject, stated);
  const markup = provider.markup(icon) ?? provider.markup(WAYPOINT_CURSOR_FALLBACK_ICON) ?? "";
  // The glyph is fitted as the marker sprite fits it, by the one rule both read, so it lands
  // where the marker's does and at the marker's size, whatever grid its set is drawn on.
  const glyph = fitGlyph(size, provider.viewBox);
  const half = size / 2;
  // The current colour is stated with the paint, because a cursor image inherits none from the
  // page: a shape the glyph fills with `currentColor` (the dot of a stroke set) is drawn white
  // like the rest of its glyph, as the marker sprite draws it.
  const paint: Record<string, string> =
    provider.paint === "fill"
      ? { color: "white", fill: "white" }
      : {
          color: "white",
          fill: "none",
          stroke: "white",
          "stroke-width": String(provider.strokeWidth),
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        };

  return {
    attributes: {
      width: String(size),
      height: String(size),
      viewBox: `0 0 ${size} ${size}`,
    },
    children: [
      {
        attributes: {
          cx: String(half),
          cy: String(half),
          r: String(half - WAYPOINT_CURSOR_RING_INSET),
          fill: color,
          stroke: "white",
          "stroke-width": "2",
        },
        tag: "circle",
      },
      {
        attributes: {
          transform: `translate(${glyph.offset} ${glyph.offset}) scale(${glyph.scale})`,
          ...paint,
        },
        children: parseGlyph(markup),
        tag: "g",
      },
    ],
    tag: "svg",
  };
};

/**
 * escapeAttribute writes a value as the text of a double-quoted attribute: the quote that would
 * end it, the ampersand that would start a reference, and the two angle brackets are written as
 * references, so no value closes its attribute or opens a tag.
 *
 * It is the one rule an SVG document of this package writes a supplied value by: the cursor's
 * here, and the marker sprite's, which writes the colour of its disc.
 */
export const escapeAttribute = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** serialize writes one node and everything under it as SVG text. */
const serialize = (node: WaypointSvgNode, namespace = ""): string => {
  const attributes = Object.entries(node.attributes)
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("");
  const open = `<${node.tag}${namespace}${attributes}`;

  if (node.children === undefined) {
    return `${open}/>`;
  }

  return `${open}>${node.children.map((child) => serialize(child)).join("")}</${node.tag}>`;
};

/**
 * renderWaypointSvg returns the SVG text of the waypoint draft preview: the tree
 * {@link describeWaypointSvg} answers, written as one document.
 *
 * Every attribute value is escaped as it is written, the draft colour among them, and the glyph
 * holds only the shapes and geometry attributes the glyph allowlist keeps, so the text carries no
 * markup of the caller's or the provider's.
 *
 * Pure and synchronous: it can be called on every draft-style change.
 *
 * @throws {MountayaElementsError} When `size` is not a finite number above 6, twice the ring's
 * inset: the ring of a smaller canvas has no radius.
 */
export const renderWaypointSvg = (input: WaypointCursorInput): string =>
  serialize(describeWaypointSvg(input, "renderWaypointSvg"), ` xmlns="${SVG_NAMESPACE}"`);

/**
 * buildWaypointCursor builds a CSS cursor value that paints the active draft as the system
 * cursor, with the hotspot on the glyph's centre.
 *
 * The `crosshair` behind the data URL is what a browser shows when it refuses the URL (a content
 * security policy that blocks them, for one), so the editing pose stays visible where an arrow
 * would say nothing.
 *
 * The drawing is percent-encoded, apostrophes included, so the value holds one quoted URL
 * whatever the colour and the provider's glyph hold: no supplied character ends the quote or
 * starts a second image.
 *
 * @throws {MountayaElementsError} When `size` is not a finite number above 6, twice the ring's
 * inset: the ring of a smaller canvas has no radius.
 */
export const buildWaypointCursor = (input: WaypointCursorInput): string => {
  const svg = serialize(
    describeWaypointSvg(input, "buildWaypointCursor"),
    ` xmlns="${SVG_NAMESPACE}"`,
  );
  // `encodeURIComponent` leaves an apostrophe as it is, and the URL is written between two.
  const encoded = encodeURIComponent(svg).replaceAll("'", "%27");
  const half = input.size / 2;

  return `url('data:image/svg+xml;utf8,${encoded}') ${half} ${half}, crosshair`;
};
