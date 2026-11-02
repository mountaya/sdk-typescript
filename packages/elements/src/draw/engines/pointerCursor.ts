import type { Map as MapLibreMap } from "maplibre-gl";

import {
  describeWaypointSvg,
  SVG_NAMESPACE,
  type WaypointSvgNode,
} from "../../editing/rules/waypointCursor.js";
import type { IconProvider } from "../../icons/rules/provider.js";

/**
 * svgElementOf builds one node of the cursor's drawing, and everything under it, as live SVG
 * elements. Each attribute is set as a value and each child is appended as a node, so no text
 * of the drawing is ever parsed as markup.
 */
const svgElementOf = (owner: Document, node: WaypointSvgNode): SVGElement => {
  const element = owner.createElementNS(SVG_NAMESPACE, node.tag);
  for (const [name, value] of Object.entries(node.attributes)) {
    element.setAttribute(name, value);
  }

  for (const child of node.children ?? []) {
    element.append(svgElementOf(owner, child));
  }

  return element;
};

/**
 * PointerCursorStyle names the live attributes the cursor paints with — the
 * draft's icon glyph and color, the same pair the rendered tile sprite reads.
 */
interface PointerCursorStyle {
  color: string;
  icon: string;
}

/**
 * PointerWaypointCursorOptions are what the cursor is drawn WITH, as opposed to what it
 * currently shows: the glyph set and the canvas size.
 *
 * Both are the host's because both belong to its sprite. The glyph markup is licensed by
 * whoever licensed it, and the size only reads as a preview when it equals the size the marker
 * lands at — a number only the code rendering that marker knows.
 */
export interface PointerWaypointCursorOptions {
  readonly provider: IconProvider;
  /**
   * The canvas size in CSS pixels: a finite number above 6, twice the ring's inset, refused by
   * name otherwise.
   */
  readonly size: number;
}

/**
 * PointerCursorPoint is the canvas-pixel position the cursor sits at. The map
 * already projects lng/lat to pixels for every mousemove event, so the engine
 * forwards the pixel directly and the cursor never re-projects.
 */
interface PointerCursorPoint {
  x: number;
  y: number;
}

/**
 * PointerWaypointCursor renders the active waypoint draft as a DOM element
 * overlaying the map canvas, so JS controls its position pixel by pixel. The
 * OS cursor is hidden for the duration of an edit (`cursor: none` on the
 * canvas) and this element becomes the only visible cursor — when the
 * snap-aware engine drives it onto a segment, the visible cursor IS the
 * magnet rather than a satellite icon under a free-roaming arrow.
 *
 * The element appends to MapLibre's canvas container so it tracks the map's
 * own positioning + a style reload re-attaching the canvas leaves no orphan
 * sibling. The drawing is the one `buildWaypointCursor` writes as text: both
 * read `describeWaypointSvg`, so the data-URL cursor and the DOM cursor render
 * the identical glyph.
 *
 * The class is render-only: it never reads the pointer, never subscribes to
 * mousemove, never knows about snap. The owning engine drives `setPosition`
 * on every coalesced pointer frame.
 */
export class PointerWaypointCursor {
  private readonly node: HTMLDivElement;
  private currentStyle: PointerCursorStyle;
  private mounted = false;

  /**
   * @throws {MountayaElementsError} When `options.size` is not a finite number above 6, twice
   * the ring's inset. Nothing is mounted before the size is read, so a refused cursor leaves no
   * node behind.
   */
  constructor(
    private readonly map: MapLibreMap,
    initial: PointerCursorStyle,
    private readonly options: PointerWaypointCursorOptions,
  ) {
    this.currentStyle = initial;
    this.node = document.createElement("div");
    // Painted first: the paint is what reads the size, and it refuses one that draws no ring
    // before a style of this node is written from it.
    this.paint();
    // Inline styles: this package ships no stylesheet for the cursor, and it must be
    // positioned absolutely against the canvas container regardless of the host's CSS. `pointer-events: none` so the
    // element never intercepts the click MapLibre is about to dispatch.
    Object.assign(this.node.style, {
      height: `${options.size}px`,
      left: "0",
      pointerEvents: "none",
      position: "absolute",
      top: "0",
      // Offscreen until the first setPosition lands — the canvas container
      // can mount the element before the engine has seen its first
      // mousemove, and a (0, 0) start would flash the cursor in the corner.
      transform: "translate3d(-9999px, -9999px, 0)",
      visibility: "visible",
      width: `${options.size}px`,
      // Compositor-friendly transform updates per frame: the browser keeps
      // the element on its own layer and never repaints the canvas to move
      // the cursor.
      willChange: "transform",
      // Above the canvas + the TerraDraw draw layers but below modals / the
      // sidenav, so the cursor reads as part of the map.
      zIndex: "5",
    });
  }

  /**
   * attach mounts the cursor element into MapLibre's canvas container. A
   * repeated call is a no-op so a style-reload replay can re-call without
   * stacking siblings.
   */
  attach(): void {
    if (this.mounted) {
      return;
    }

    this.map.getCanvasContainer().appendChild(this.node);
    this.mounted = true;
  }

  /**
   * setStyle re-paints the cursor with the given icon glyph and color, so a
   * side-panel attribute flip updates the visible cursor live without a
   * re-attach round-trip. The element node stays the same; only the drawing
   * under it is replaced.
   */
  setStyle(style: PointerCursorStyle): void {
    this.currentStyle = style;
    this.paint();
  }

  /**
   * setPosition writes a `transform: translate3d(...)` so the cursor is
   * centred on the given canvas pixel. Centering subtracts half the canvas
   * size from the pixel — the cursor sprite's hotspot is its own centre,
   * matching the OS cursor's `Xhot Yhot` and the tile sprite's icon centre.
   */
  setPosition(point: PointerCursorPoint): void {
    const half = this.options.size / 2;
    this.node.style.transform = `translate3d(${point.x - half}px, ${point.y - half}px, 0)`;
  }

  /**
   * setVisible toggles the element's `visibility` so a pointer-out hides the
   * cursor cleanly + a pointer-in shows it again, all without unmounting
   * (the next setPosition would otherwise need to wait until the element
   * re-attaches). `visibility: hidden` keeps the layout slot live so the
   * compositor layer survives the round trip.
   */
  setVisible(visible: boolean): void {
    this.node.style.visibility = visible ? "visible" : "hidden";
  }

  /**
   * dispose removes the cursor element from the canvas container. A
   * repeated call is a no-op so a teardown that fires after a style-reload
   * unmount leaves the DOM untouched.
   */
  dispose(): void {
    if (!this.mounted) {
      return;
    }

    this.node.remove();
    this.mounted = false;
  }

  /**
   * paint replaces the element's drawing with the current style's, built node by node from the
   * tree {@link describeWaypointSvg} answers. The data-URL cursor writes the same tree as text,
   * so both visible cursors paint the identical glyph in the identical canvas.
   *
   * The draft colour and the provider's markup never reach `innerHTML`: the colour is set as an
   * attribute value and the glyph arrives as parsed shapes, so neither becomes an element of the
   * host page.
   */
  private paint(): void {
    const drawing = describeWaypointSvg(
      { ...this.currentStyle, ...this.options },
      "PointerWaypointCursor",
    );

    this.node.replaceChildren(svgElementOf(this.node.ownerDocument, drawing));
  }
}
